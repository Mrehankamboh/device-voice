package com.devicevoice.client

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.Gravity
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import java.util.Locale

class WakeService : Service(), TextToSpeech.OnInitListener {
    private val handler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var speaker: TextToSpeech? = null
    private var orb: OrbitView? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var alive = false
    private var paused = false
    private var stage = Stage.WAKE
    private var turn = 0
    private var canceling = false
    private var armed = false
    private var listenGen = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        speaker = TextToSpeech(this, this)
        val power = getSystemService(POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "voice:nova").apply {
            setReferenceCounted(false)
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) speaker?.language = Locale.US
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startInForeground()
        when (intent?.action) {
            ACTION_STOP -> {
                getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(WAKE, false).apply()
                shutdown()
                return START_NOT_STICKY
            }
            ACTION_PAUSE -> {
                paused = true
                quietCancel()
                return START_STICKY
            }
            ACTION_RESUME -> {
                paused = false
                stage = Stage.WAKE
                schedule(250)
                return START_STICKY
            }
        }
        alive = true
        paused = false
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(WAKE, true).apply()
        if (wakeLock?.isHeld != true) wakeLock?.acquire()
        if (recognizer == null) openMic()
        schedule(200)
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(WAKE, false)) {
            try {
                startForegroundService(Intent(this, WakeService::class.java))
            } catch (_: Exception) {
            }
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        alive = false
        recognizer?.destroy()
        recognizer = null
        hideOrb()
        if (wakeLock?.isHeld == true) wakeLock?.release()
        speaker?.shutdown()
        super.onDestroy()
    }

    private fun startInForeground() {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel(CHANNEL, "Hey Nova", NotificationManager.IMPORTANCE_LOW)
            channel.setSound(null, null)
            manager.createNotificationChannel(channel)
        }
        val stop = PendingIntent.getService(
            this,
            1,
            Intent(this, WakeService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notification: Notification = NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("Voice")
            .setContentText("Listening for Hey Nova")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stop)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(7, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(7, notification)
        }
    }

    private fun openMic() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) return
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(this).also { speech ->
            speech.setRecognitionListener(object : RecognitionListener {
                override fun onResults(bundle: Bundle?) = heard(textOf(bundle), false)
                override fun onPartialResults(bundle: Bundle?) = heard(textOf(bundle), true)
                override fun onError(error: Int) {
                    if (canceling) {
                        canceling = false
                        return
                    }
                    if (!alive || paused) return
                    if (stage == Stage.COMMAND) {
                        stage = Stage.WAKE
                        hideOrb()
                    }
                    schedule(if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) 900 else 450)
                }
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
        }
    }

    private fun textOf(bundle: Bundle?): String {
        return bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
    }

    private fun heard(raw: String, partial: Boolean) {
        if (!alive || paused || !armed || raw.isBlank()) return
        if (stage == Stage.WAKE) {
            val rest = afterHeyNova(raw) ?: return
            armed = false
            turn += 1
            showOrb()
            quietCancel()
            if (rest.isEmpty()) {
                stage = Stage.COMMAND
                schedule(300)
                return
            }
            finish(rest, turn)
            return
        }
        if (partial) return
        armed = false
        turn += 1
        quietCancel()
        finish(raw, turn)
    }

    private fun finish(text: String, ticket: Int) {
        stage = Stage.WAKE
        Assistant.run(applicationContext, text) { spoken ->
            handler.post {
                if (ticket != turn) return@post
                speak(spoken)
                handler.postDelayed({
                    if (ticket == turn) hideOrb()
                }, 2800)
                schedule(700)
            }
        }
    }

    private fun speak(text: String) {
        val voice = speaker ?: return
        voice.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
                handler.post { hideOrb() }
            }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                handler.post { hideOrb() }
            }
        })
        voice.speak(text, TextToSpeech.QUEUE_FLUSH, null, "nova")
    }

    private fun schedule(delay: Long) {
        listenGen += 1
        val ticket = listenGen
        handler.postDelayed({
            if (!alive || paused || ticket != listenGen) return@postDelayed
            val speech = recognizer
            if (speech == null) {
                openMic()
                schedule(400)
                return@postDelayed
            }
            val listen = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
            }
            try {
                armed = true
                speech.startListening(listen)
            } catch (_: Exception) {
                armed = false
                recognizer?.destroy()
                recognizer = null
                schedule(800)
            }
        }, delay)
    }

    private fun quietCancel() {
        canceling = true
        try {
            recognizer?.cancel()
        } catch (_: Exception) {
            canceling = false
        }
        handler.postDelayed({ canceling = false }, 400)
    }

    private fun showOrb() {
        if (!android.provider.Settings.canDrawOverlays(this) || orb != null) return
        val view = OrbitView(this, null)
        val size = (200 * resources.displayMetrics.density).toInt()
        val params = WindowManager.LayoutParams(
            size,
            size,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        )
        params.gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
        params.y = (48 * resources.displayMetrics.density).toInt()
        try {
            getSystemService(WindowManager::class.java).addView(view, params)
            orb = view
        } catch (_: Exception) {
            orb = null
        }
    }

    private fun hideOrb() {
        val view = orb ?: return
        orb = null
        try {
            getSystemService(WindowManager::class.java).removeView(view)
        } catch (_: Exception) {
        }
    }

    private fun shutdown() {
        alive = false
        turn += 1
        listenGen += 1
        paused = true
        recognizer?.destroy()
        recognizer = null
        hideOrb()
        if (wakeLock?.isHeld == true) wakeLock?.release()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private enum class Stage { WAKE, COMMAND }

    companion object {
        const val ACTION_STOP = "stop"
        const val ACTION_PAUSE = "pause"
        const val ACTION_RESUME = "resume"
        const val PREFS = "voice"
        const val WAKE = "wake"
        private const val CHANNEL = "nova"
    }
}

private fun afterHeyNova(raw: String): String? {
    val text = raw.lowercase().replace(Regex("[^a-z ]"), " ").replace(Regex("\\s+"), " ").trim()
    val found = Regex("^hey nova(?:\\s+(.*))?$").find(text) ?: return null
    return found.groupValues.getOrNull(1)?.trim().orEmpty()
}
