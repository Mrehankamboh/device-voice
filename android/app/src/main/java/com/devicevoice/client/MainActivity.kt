package com.devicevoice.client

import android.Manifest
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import java.util.Locale

class MainActivity : AppCompatActivity(), TextToSpeech.OnInitListener {
    private var recognizer: SpeechRecognizer? = null
    private var speaker: TextToSpeech? = null
    private var askedRuntime = false
    private var overlayDialog: AlertDialog? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        speaker = TextToSpeech(this, this)
        val message = findViewById<EditText>(R.id.message)
        val reply = findViewById<TextView>(R.id.reply)
        val send = {
            val text = message.text.toString().trim()
            if (text.isNotEmpty()) {
                message.text.clear()
                runCommand(text, reply)
            }
        }
        findViewById<View>(R.id.send).setOnClickListener { send() }
        message.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_SEND) {
                send()
                true
            } else {
                false
            }
        }
        findViewById<View>(R.id.talk).setOnTouchListener { _, event ->
            if (event.action == MotionEvent.ACTION_DOWN) startTalk(reply)
            if (event.action == MotionEvent.ACTION_UP || event.action == MotionEvent.ACTION_CANCEL) recognizer?.stopListening()
            true
        }
        findViewById<Button>(R.id.wake).setOnClickListener { toggleWake(reply) }
        findViewById<Button>(R.id.language).setOnClickListener {
            val next = Listen.language(this).next()
            Listen.setLanguage(this, next)
            showLanguage()
            reply.text = when (next) {
                Language.AUTO -> "Listening in English, and in Urdu or Hindi when the phone can tell which you speak. Replies are in English."
                else -> "Listening in ${next.label}. Replies are in English."
            }
        }
        showLanguage()
        findViewById<Button>(R.id.control).setOnClickListener { askFullControl() }
    }

    private fun showControl() {
        val on = ControlService.ready()
        findViewById<Button>(R.id.control).apply {
            text = if (on) "Full control is on" else "Turn on full control"
            setBackgroundResource(if (on) R.drawable.bg_chip_on else R.drawable.bg_chip)
        }
    }

    /** The word under the orb: READY, LISTENING, WORKING or OFF. */
    private fun showState(word: String) {
        findViewById<TextView>(R.id.state).apply {
            text = word
            setTextColor(if (word == "OFF") 0xff7d8674.toInt() else 0xffd7f25b.toInt())
        }
    }

    private fun readyWord(): String = if (wakeWanted()) "READY" else "OFF"

    /** Explains full control, then opens Accessibility settings, where only the user can turn it on. */
    private fun askFullControl() {
        val on = ControlService.ready()
        AlertDialog.Builder(this)
            .setTitle(if (on) "Full control is on" else "Turn on full control")
            .setMessage(
                (if (on) "To turn it off, " else "In Accessibility, choose Voice (or Installed apps, then Voice) and turn it on. ") +
                    (if (on) "choose Voice in Accessibility and turn it off.\n\n" else "\n\n") +
                    "With it on, Hey Nova can go home or back, open notifications, lock the phone, take a screenshot, " +
                    "scroll, tap a button you name, type for you and flip the Wi-Fi or Bluetooth switch. Voice reads " +
                    "the screen only for those commands and keeps nothing. Calls and messages still wait for you to press call or send."
            )
            .setPositiveButton("Open Accessibility") { _, _ ->
                try {
                    startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                } catch (_: Exception) {
                }
            }
            .setNegativeButton("Not now", null)
            .show()
    }

    private fun showLanguage() {
        findViewById<Button>(R.id.language).text = "Language: ${Listen.language(this).label}"
    }

    override fun onResume() {
        super.onResume()
        showControl()
        ensureWake()
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) speaker?.language = Locale.US
    }

    override fun onDestroy() {
        overlayDialog?.dismiss()
        recognizer?.destroy()
        speaker?.shutdown()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        ensureWake()
    }

    /** Hey Nova runs unless the user turned it off (notification Stop or the button here). */
    private fun wakeWanted(): Boolean = !WakeService.prefs(this).getBoolean(WakeService.USER_OFF, false)

    private fun showWakeState() {
        val on = wakeWanted()
        findViewById<Button>(R.id.wake).apply {
            text = if (on) "Turn off Hey Nova" else "Turn on Hey Nova"
            setBackgroundResource(if (on) R.drawable.bg_chip_on else R.drawable.bg_chip)
        }
        findViewById<TextView>(R.id.status).apply {
            text = if (on) "Listening" else "Off"
            setCompoundDrawablesRelativeWithIntrinsicBounds(if (on) R.drawable.dot_on else R.drawable.dot_off, 0, 0, 0)
        }
        showState(readyWord())
    }

    private fun toggleWake(reply: TextView) {
        if (wakeWanted()) {
            WakeService.prefs(this).edit()
                .putBoolean(WakeService.USER_OFF, true)
                .putBoolean(WakeService.WAKE, false)
                .apply()
            stopService(Intent(this, WakeService::class.java))
            reply.text = "Hey Nova is off. The Mic button and typing still work."
            showWakeState()
            return
        }
        WakeService.prefs(this).edit().putBoolean(WakeService.USER_OFF, false).apply()
        askedRuntime = false
        reply.text = "Hey Nova is on. Say Hey Nova, then your command."
        ensureWake()
    }

    private fun ensureWake() {
        showWakeState()
        if (!wakeWanted()) return
        val needed = mutableListOf<String>()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) needed += Manifest.permission.RECORD_AUDIO
        if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) needed += Manifest.permission.READ_CONTACTS
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            needed += Manifest.permission.POST_NOTIFICATIONS
        }
        val reply = findViewById<TextView>(R.id.reply)
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            reply.text = "Allow the microphone and notifications. Then Hey Nova works after you leave this screen."
            if (!askedRuntime) {
                askedRuntime = true
                requestPermissions(needed.toTypedArray(), 1)
            }
            return
        }
        if (needed.isNotEmpty() && !askedRuntime) {
            askedRuntime = true
            requestPermissions(needed.toTypedArray(), 1)
        }
        try {
            startForegroundService(Intent(this, WakeService::class.java))
        } catch (_: Exception) {
            reply.text = "Android did not let Hey Nova start. Close and open Voice to try again."
            return
        }
        getSystemService(NotificationManager::class.java).cancel(BootReceiver.NOTIFICATION)
        val prefs = WakeService.prefs(this)
        if (!Settings.canDrawOverlays(this) && !prefs.getBoolean(ASKED_OVERLAY, false)) {
            prefs.edit().putBoolean(ASKED_OVERLAY, true).apply()
            askOverlay()
            return
        }
        val power = getSystemService(POWER_SERVICE) as PowerManager
        if (!power.isIgnoringBatteryOptimizations(packageName) && !prefs.getBoolean(ASKED_BATTERY, false)) {
            prefs.edit().putBoolean(ASKED_BATTERY, true).apply()
            try {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            } catch (_: Exception) {
            }
        }
    }

    /** Asked once. Without it Android blocks Hey Nova from opening WhatsApp or the dialer while Voice is closed. */
    private fun askOverlay() {
        if (overlayDialog?.isShowing == true) return
        overlayDialog = AlertDialog.Builder(this)
            .setTitle("Let Hey Nova open apps")
            .setMessage(
                "Turn on \"Display over other apps\" for Voice. Android needs it so Hey Nova can show the orb and " +
                    "open WhatsApp, YouTube or the dialer while Voice is closed. Without it, Voice shows a notification " +
                    "you tap instead."
            )
            .setPositiveButton("Open settings") { _, _ ->
                try {
                    startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
                } catch (_: Exception) {
                }
            }
            .setNegativeButton("Not now", null)
            .show()
    }

    private fun runCommand(text: String, reply: TextView) {
        findViewById<TextView>(R.id.heard).apply {
            this.text = text
            visibility = View.VISIBLE
        }
        reply.text = "Working."
        showState("WORKING")
        Assistant.run(this, text) { spoken ->
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                reply.text = spoken
                showState(readyWord())
                val thread = findViewById<ScrollView>(R.id.thread)
                thread.post { thread.fullScroll(View.FOCUS_DOWN) }
                speaker?.speak(spoken, TextToSpeech.QUEUE_FLUSH, null, "voice")
            }
        }
    }

    private fun startTalk(reply: TextView) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1)
            reply.text = "Allow the microphone, then hold to talk."
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            reply.text = "Voice recognition is not available. Type instead."
            return
        }
        wakeAction(WakeService.ACTION_PAUSE)
        showState("LISTENING")
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(this).also { speech ->
            speech.setRecognitionListener(object : RecognitionListener {
                override fun onResults(bundle: Bundle?) {
                    val spoken = Hearing.pick(Listen.guesses(bundle))
                    if (spoken.isNotBlank()) runCommand(spoken, reply) else showState(readyWord())
                    wakeAction(WakeService.ACTION_RESUME)
                }
                override fun onError(error: Int) {
                    reply.text = "I did not hear that. Hold to talk again, or type."
                    showState(readyWord())
                    wakeAction(WakeService.ACTION_RESUME)
                }
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            speech.startListening(Listen.intent(this, preferOffline = false, command = true))
        }
    }

    /** Pause or resume Hey Nova around the Mic button, but never start it when the user turned it off. */
    private fun wakeAction(action: String) {
        if (!wakeWanted()) return
        try {
            startService(Intent(this, WakeService::class.java).setAction(action))
        } catch (_: Exception) {
        }
    }

    companion object {
        private const val ASKED_OVERLAY = "askedOverlay"
        private const val ASKED_BATTERY = "askedBattery"
    }
}
