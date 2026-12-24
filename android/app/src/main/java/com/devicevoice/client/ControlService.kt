package com.devicevoice.client

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Full control: an accessibility service the user turns on in Settings > Accessibility > Voice.
 * It lets Hey Nova press Home and Back, open notifications, lock the phone, take screenshots,
 * scroll, tap a button by its name, type into a text box and flip settings switches.
 * It reads the screen only when a command asks it to, and keeps nothing.
 */
class ControlService : AccessibilityService() {
    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}

    override fun onInterrupt() {}

    fun run(action: GlobalAction): Boolean {
        val global = when (action) {
            GlobalAction.HOME -> GLOBAL_ACTION_HOME
            GlobalAction.BACK -> GLOBAL_ACTION_BACK
            GlobalAction.RECENTS -> GLOBAL_ACTION_RECENTS
            GlobalAction.NOTIFICATIONS -> GLOBAL_ACTION_NOTIFICATIONS
            GlobalAction.QUICK_SETTINGS -> GLOBAL_ACTION_QUICK_SETTINGS
            GlobalAction.POWER -> GLOBAL_ACTION_POWER_DIALOG
            GlobalAction.LOCK -> if (Build.VERSION.SDK_INT >= 28) GLOBAL_ACTION_LOCK_SCREEN else return false
            GlobalAction.SCREENSHOT -> if (Build.VERSION.SDK_INT >= 28) GLOBAL_ACTION_TAKE_SCREENSHOT else return false
            GlobalAction.SCROLL_DOWN -> return scroll(forward = true)
            GlobalAction.SCROLL_UP -> return scroll(forward = false)
        }
        return performGlobalAction(global)
    }

    /** Taps the on-screen item whose text or description best matches [label]. */
    fun tap(label: String): Boolean {
        val want = Names.normalize(label)
        if (want.isEmpty()) return false
        val root = rootInActiveWindow ?: return false
        var exact: AccessibilityNodeInfo? = null
        var partial: AccessibilityNodeInfo? = null
        walk(root) { node ->
            if (!node.isVisibleToUser) return@walk
            val words = Names.normalize(listOfNotNull(node.text, node.contentDescription, node.hintText).joinToString(" "))
            if (words.isEmpty()) return@walk
            if (words == want && exact == null) exact = node
            else if (partial == null && (" $words ").contains(" $want ")) partial = node
        }
        val target = exact ?: partial ?: return false
        return click(target)
    }

    /** Types [text] into the focused text box, or the first one on screen. */
    fun type(text: String): Boolean {
        val root = rootInActiveWindow ?: return false
        var box = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable }
        if (box == null) walk(root) { node -> if (box == null && node.isEditable && node.isVisibleToUser) box = node }
        val field = box ?: return false
        val before = field.text?.toString().orEmpty().takeUnless { field.isShowingHintText }.orEmpty()
        val joined = if (before.isBlank()) text else "$before $text"
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, joined) }
        return field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    /** Presses the camera app's shutter button, found by its name. */
    fun pressShutter() {
        for (name in listOf("shutter", "take photo", "take picture", "capture", "camera shutter")) {
            if (tap(name)) return
        }
    }

    /**
     * Flips the switch for [setting] in the settings page or panel Voice just opened, then closes it.
     * Leaves it alone when it is already the way the user asked.
     */
    fun flipSwitch(setting: Setting, on: Boolean) {
        val root = rootInActiveWindow ?: return
        val hint = when (setting) {
            Setting.WIFI -> Regex("wi.?fi", RegexOption.IGNORE_CASE)
            Setting.BLUETOOTH -> Regex("bluetooth", RegexOption.IGNORE_CASE)
            Setting.DATA -> Regex("mobile data|data", RegexOption.IGNORE_CASE)
            Setting.AIRPLANE -> Regex("airplane|aeroplane|flight", RegexOption.IGNORE_CASE)
            Setting.LOCATION -> Regex("location", RegexOption.IGNORE_CASE)
            Setting.HOTSPOT -> Regex("hotspot", RegexOption.IGNORE_CASE)
        }
        val switches = mutableListOf<AccessibilityNodeInfo>()
        walk(root) { node -> if (node.isCheckable && node.isVisibleToUser) switches += node }
        if (switches.isEmpty()) return
        // Prefer the switch whose own row names the setting; otherwise the first switch on the page.
        val named = switches.firstOrNull { node -> hint.containsMatchIn(rowText(node)) }
        val target = named ?: switches.first()
        if (target.isChecked != on) click(target)
        if (Build.VERSION.SDK_INT >= 29 && setting in setOf(Setting.WIFI, Setting.DATA)) {
            // Close the panel so the user is back where they were.
            android.os.Handler(mainLooper).postDelayed({ performGlobalAction(GLOBAL_ACTION_BACK) }, 900)
        }
    }

    private fun rowText(node: AccessibilityNodeInfo): String {
        val parts = mutableListOf<CharSequence>()
        node.text?.let(parts::add)
        node.contentDescription?.let(parts::add)
        val parent = node.parent ?: return parts.joinToString(" ")
        for (i in 0 until parent.childCount) {
            val child = parent.getChild(i) ?: continue
            child.text?.let(parts::add)
            child.contentDescription?.let(parts::add)
        }
        parent.contentDescription?.let(parts::add)
        return parts.joinToString(" ")
    }

    private fun scroll(forward: Boolean): Boolean {
        val root = rootInActiveWindow ?: return false
        var best: AccessibilityNodeInfo? = null
        var bestArea = 0
        val rect = Rect()
        walk(root) { node ->
            if (!node.isScrollable || !node.isVisibleToUser) return@walk
            node.getBoundsInScreen(rect)
            val area = rect.width() * rect.height()
            if (area > bestArea) {
                bestArea = area
                best = node
            }
        }
        val list = best ?: return false
        val action = if (forward) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        return list.performAction(action)
    }

    /** Clicks the node, or the nearest clickable parent, or taps its centre as a last resort. */
    private fun click(node: AccessibilityNodeInfo): Boolean {
        var current: AccessibilityNodeInfo? = node
        var depth = 0
        while (current != null && depth < 6) {
            if (current.isClickable && current.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
            current = current.parent
            depth++
        }
        val rect = Rect()
        node.getBoundsInScreen(rect)
        if (rect.isEmpty) return false
        val path = Path().apply { moveTo(rect.exactCenterX(), rect.exactCenterY()) }
        val gesture = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 60)).build()
        return dispatchGesture(gesture, null, null)
    }

    private fun walk(node: AccessibilityNodeInfo, visit: (AccessibilityNodeInfo) -> Unit) {
        val stack = ArrayDeque<AccessibilityNodeInfo>()
        stack.addLast(node)
        var seen = 0
        while (stack.isNotEmpty() && seen < 3000) {
            val next = stack.removeLast()
            seen++
            visit(next)
            for (i in next.childCount - 1 downTo 0) next.getChild(i)?.let(stack::addLast)
        }
    }


    companion object {
        @Volatile
        var instance: ControlService? = null
            private set

        fun ready(): Boolean = instance != null
    }
}
