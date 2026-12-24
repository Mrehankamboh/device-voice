package com.devicevoice.client

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.AlarmClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.KeyEvent

/** Carries out device-control commands. Each function returns what Voice says back. */
object Control {
    private val main = Handler(Looper.getMainLooper())

    fun alarm(context: Context, command: Alarm): String {
        val intent = Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, command.hour)
            .putExtra(AlarmClock.EXTRA_MINUTES, command.minute)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        command.label?.let { intent.putExtra(AlarmClock.EXTRA_MESSAGE, it) }
        val time = clock(command.hour, command.minute)
        val done = if (command.label != null) "I'll remind you to ${command.label} at $time." else "Alarm set for $time."
        return say(PhoneActions.launch(context, intent, "the clock"), done, "the alarm", "I couldn't find a clock app.")
    }

    fun timer(context: Context, command: Timer): String {
        val intent = Intent(AlarmClock.ACTION_SET_TIMER)
            .putExtra(AlarmClock.EXTRA_LENGTH, command.seconds)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        command.label?.let { intent.putExtra(AlarmClock.EXTRA_MESSAGE, it) }
        val length = length(command.seconds)
        val done = if (command.label != null) "I'll remind you to ${command.label} in $length." else "Timer set for $length."
        return say(PhoneActions.launch(context, intent, "the clock"), done, "the timer", "I couldn't find a clock app.")
    }

    fun torch(context: Context, on: Boolean): String {
        val cameras = context.getSystemService(CameraManager::class.java) ?: return "This phone has no flashlight."
        return try {
            val id = cameras.cameraIdList.firstOrNull {
                cameras.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            } ?: return "This phone has no flashlight."
            cameras.setTorchMode(id, on)
            if (on) "Flashlight on." else "Flashlight off."
        } catch (_: Exception) {
            "I couldn't use the flashlight. Another app may be using the camera."
        }
    }

    fun media(context: Context, action: MediaAction): String {
        val key = when (action) {
            MediaAction.PLAY -> KeyEvent.KEYCODE_MEDIA_PLAY
            MediaAction.PAUSE -> KeyEvent.KEYCODE_MEDIA_PAUSE
            MediaAction.PREVIOUS -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
        }
        val audio = context.getSystemService(AudioManager::class.java)
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, key))
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, key))
        return when (action) {
            MediaAction.PLAY -> "Playing."
            MediaAction.PAUSE -> "Paused."
            MediaAction.PREVIOUS -> "Previous song."
        }
    }

    fun volume(context: Context, percent: Int): String {
        val audio = context.getSystemService(AudioManager::class.java)
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        audio.setStreamVolume(AudioManager.STREAM_MUSIC, (max * percent + 50) / 100, AudioManager.FLAG_SHOW_UI)
        return when (percent) {
            0 -> "Muted."
            100 -> "Volume at maximum."
            else -> "Volume at $percent percent."
        }
    }

    /** Needs "Modify system settings" for Voice. Without it, Voice opens that page and says so. */
    fun brightness(context: Context, command: Brightness): String {
        if (!Settings.System.canWrite(context)) {
            val page = Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:${context.packageName}"))
            PhoneActions.launch(context, page, "the brightness permission")
            return "Allow Voice to modify system settings, then ask again."
        }
        val resolver = context.contentResolver
        Settings.System.putInt(resolver, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
        val now = Settings.System.getInt(resolver, Settings.System.SCREEN_BRIGHTNESS, 128)
        val target = when {
            command.percent != null -> command.percent * 255 / 100
            command.up -> now + 64
            else -> now - 64
        }.coerceIn(5, 255)
        Settings.System.putInt(resolver, Settings.System.SCREEN_BRIGHTNESS, target)
        return "Brightness at ${target * 100 / 255} percent."
    }

    /** Silent mode and Do Not Disturb need "Do Not Disturb access" for Voice. Vibrate and normal do not. */
    fun ringer(context: Context, mode: RingerMode): String {
        val audio = context.getSystemService(AudioManager::class.java)
        val notifications = context.getSystemService(NotificationManager::class.java)
        val needsAccess = mode != RingerMode.VIBRATE && mode != RingerMode.NORMAL
        if (needsAccess && !notifications.isNotificationPolicyAccessGranted) {
            PhoneActions.launch(context, Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS), "Do Not Disturb access")
            return "Allow Do Not Disturb access for Voice, then ask again."
        }
        return try {
            when (mode) {
                RingerMode.SILENT -> {
                    audio.ringerMode = AudioManager.RINGER_MODE_SILENT
                    "The phone is on silent."
                }
                RingerMode.VIBRATE -> {
                    audio.ringerMode = AudioManager.RINGER_MODE_VIBRATE
                    "The phone is on vibrate."
                }
                RingerMode.NORMAL -> {
                    audio.ringerMode = AudioManager.RINGER_MODE_NORMAL
                    "The ringer is on."
                }
                RingerMode.DND_ON -> {
                    notifications.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_PRIORITY)
                    "Do Not Disturb is on."
                }
                RingerMode.DND_OFF -> {
                    notifications.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL)
                    "Do Not Disturb is off."
                }
            }
        } catch (_: SecurityException) {
            "Android did not let me change that. Allow Do Not Disturb access for Voice, then ask again."
        }
    }

    fun battery(context: Context): String {
        val battery = context.getSystemService(BatteryManager::class.java)
        val level = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        if (level <= 0) return "I couldn't read the battery."
        val charging = battery.isCharging
        return if (charging) "The battery is at $level percent and charging." else "The battery is at $level percent."
    }

    fun navigate(context: Context, place: String): String {
        val drive = Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${Uri.encode(place)}"))
        val result = PhoneActions.launch(context, drive, "directions")
        if (result != Opened.NO) return say(result, "Getting directions to $place.", "directions", "")
        val map = Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=${Uri.encode(place)}"))
        return say(PhoneActions.launch(context, map, "the map"), "Showing $place on the map.", "the map", "I couldn't find a maps app.")
    }

    fun camera(context: Context, selfie: Boolean): String {
        val intent = Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)
        if (selfie) {
            // Not every camera app honours these, but most open the front camera with them.
            intent.putExtra("android.intent.extras.CAMERA_FACING", 1)
            intent.putExtra("android.intent.extras.LENS_FACING_FRONT", 1)
            intent.putExtra("android.intent.extra.USE_FRONT_CAMERA", true)
        }
        val done = if (ControlService.ready()) {
            // With full control on, press the shutter once the camera has opened.
            main.postDelayed({ ControlService.instance?.pressShutter() }, 2500)
            if (selfie) "Taking a selfie." else "Taking a photo."
        } else {
            "The camera is open."
        }
        return say(PhoneActions.launch(context, intent, "the camera"), done, "the camera", "I couldn't open the camera.")
    }

    /**
     * Android stopped letting apps switch Wi-Fi, Bluetooth and the rest by themselves. Voice opens the
     * switch and, with full control on, flips it the way you asked.
     */
    fun toggle(context: Context, command: Toggle): String {
        val page = when (command.setting) {
            Setting.WIFI -> if (Build.VERSION.SDK_INT >= 29) Intent(Settings.Panel.ACTION_WIFI) else Intent(Settings.ACTION_WIFI_SETTINGS)
            Setting.BLUETOOTH -> Intent(Settings.ACTION_BLUETOOTH_SETTINGS)
            Setting.DATA -> if (Build.VERSION.SDK_INT >= 29) Intent(Settings.Panel.ACTION_INTERNET_CONNECTIVITY) else Intent(Settings.ACTION_DATA_ROAMING_SETTINGS)
            Setting.AIRPLANE -> Intent(Settings.ACTION_AIRPLANE_MODE_SETTINGS)
            Setting.LOCATION -> Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
            Setting.HOTSPOT -> Intent(Settings.ACTION_WIRELESS_SETTINGS)
        }
        val label = command.setting.label
        val opened = PhoneActions.launch(context, page, label)
        if (opened == Opened.NO) return "I couldn't open the $label settings."
        if (opened == Opened.TAP) return "Tap the notification to open $label."
        val want = command.on ?: return "Here are the $label settings."
        val service = ControlService.instance
        if (service == null) {
            return "Here is $label. Tap the switch to turn it ${if (want) "on" else "off"}. Turn on full control and I can do this for you."
        }
        main.postDelayed({ service.flipSwitch(command.setting, want) }, 1200)
        return "Turning $label ${if (want) "on" else "off"}."
    }

    /** Opens a text message with the words filled in. You press send, so Voice never texts anyone by itself. */
    fun sms(context: Context, number: String, name: String, message: String): String {
        val digits = number.filter { it.isDigit() || it == '+' }
        val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$digits")).putExtra("sms_body", message)
        return say(PhoneActions.launch(context, intent, "the message"), "Your message to $name is ready. Press send.", "the message to $name", "I couldn't open messages.")
    }

    fun system(context: Context, action: GlobalAction): String {
        val service = ControlService.instance ?: return needFullControl(context)
        val ok = service.run(action)
        if (!ok) {
            return when (action) {
                GlobalAction.SCROLL_DOWN, GlobalAction.SCROLL_UP -> "There is nothing to scroll here."
                GlobalAction.LOCK, GlobalAction.SCREENSHOT -> "This phone needs Android 9 or newer for that."
                else -> "I couldn't do that."
            }
        }
        return when (action) {
            GlobalAction.HOME -> "Home."
            GlobalAction.BACK -> "Back."
            GlobalAction.RECENTS -> "Recent apps."
            GlobalAction.NOTIFICATIONS -> "Your notifications."
            GlobalAction.QUICK_SETTINGS -> "Quick settings."
            GlobalAction.LOCK -> "Locked."
            GlobalAction.SCREENSHOT -> "Screenshot taken."
            GlobalAction.POWER -> "Power menu."
            GlobalAction.SCROLL_DOWN -> "Scrolled down."
            GlobalAction.SCROLL_UP -> "Scrolled up."
        }
    }

    fun tap(context: Context, label: String): String {
        val service = ControlService.instance ?: return needFullControl(context)
        return if (service.tap(label)) "Tapped $label." else "I couldn't find $label on the screen."
    }

    fun type(context: Context, text: String): String {
        val service = ControlService.instance ?: return needFullControl(context)
        return if (service.type(text)) "Typed it." else "Tap a text box first, then ask me to type."
    }

    fun help(): String {
        return "I can set alarms, timers and reminders, turn the flashlight on or off, control music, volume, brightness " +
            "and silent mode, tell the battery level, give directions, take a photo, open WhatsApp, call or text a contact, " +
            "and with full control on, go home or back, open notifications, lock the phone, take a screenshot, scroll, " +
            "tap buttons and type for you."
    }

    private fun needFullControl(context: Context): String {
        PhoneActions.launch(context, Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS), "full control")
        return "Turn on full control first: in Accessibility, choose Voice and turn it on."
    }

    private fun say(result: Opened, yes: String, label: String, no: String): String = when (result) {
        Opened.YES -> yes
        Opened.TAP -> "Tap the notification to open $label."
        Opened.NO -> no
    }

    private fun clock(hour: Int, minute: Int): String {
        val h = if (hour % 12 == 0) 12 else hour % 12
        val m = if (minute == 0) "" else ":%02d".format(minute)
        return "$h$m ${if (hour < 12) "AM" else "PM"}"
    }

    fun length(seconds: Int): String {
        val h = seconds / 3600
        val m = (seconds % 3600) / 60
        val s = seconds % 60
        val parts = mutableListOf<String>()
        if (h > 0) parts += if (h == 1) "1 hour" else "$h hours"
        if (m > 0) parts += if (m == 1) "1 minute" else "$m minutes"
        if (s > 0) parts += if (s == 1) "1 second" else "$s seconds"
        return parts.joinToString(" ")
    }
}
