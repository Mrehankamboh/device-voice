package com.devicevoice.client

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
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

    /** True while a reply is being spoken. The mic stays closed so it does not hear its own voice. */
    private var speaking = false
    private var speakGen = 0

    /** True while a command runs. Listening restarts after its reply is spoken. */
    private var working = false

    /** Quiet sessions in a row. Each one waits a little longer before listening again, up to 3 seconds. */
    private var misses = 0

    /** Ask for on-device recognition first. Turned off when the phone has no offline model. */
    private var preferOffline = true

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
        if (!startInForeground()) return START_NOT_STICKY
        when (intent?.action) {
            ACTION_STOP -> {
                prefs(this).edit()
                    .putBoolean(WAKE, false)
                    .putBoolean(USER_OFF, true)
                    .apply()
                shutdown()
                return START_NOT_STICKY
            }
            ACTION_PAUSE -> {
                paused = true
                listenGen += 1
                quietCancel()
                releaseAwake()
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
        prefs(this).edit().putBoolean(WAKE, true).apply()
        if (recognizer == null) openMic()
        schedule(200)
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (prefs(this).getBoolean(WAKE, false)) {
            try {
                startForegroundService(Intent(this, WakeService::class.java))
            } catch (_: Exception) {
            }
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        alive = false
        handler.removeCallbacksAndMessages(null)
        recognizer?.destroy()
        recognizer = null
        hideOrb()
        releaseAwake()
        speaker?.shutdown()
        super.onDestroy()
    }

    private fun startInForeground(): Boolean {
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
        val open = PendingIntent.getActivity(
            this,
            2,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notification: Notification = NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("Voice")
            .setContentText("Listening for Hey Nova")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stop)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(7, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(7, notification)
            }
            return true
        } catch (_: Exception) {
            // Android refused a microphone service right now (for example, started from the background
            // or without the microphone permission). Stop cleanly instead of crashing; opening Voice starts it again.
            alive = false
            stopSelf()
            return false
        }
    }

    private fun openMic() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) return
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(this).also { speech ->
            speech.setRecognitionListener(object : RecognitionListener {
                override fun onResults(bundle: Bundle?) = heard(textOf(bundle))
                override fun onPartialResults(bundle: Bundle?) = partial(textOf(bundle))
                override fun onError(error: Int) = failed(error)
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

    /**
     * Partial results only show the orb when the wake phrase starts. They never run a command:
     * "Hey Nova call Ali" may still be growing into "... on WhatsApp".
     */
    private fun partial(raw: String) {
        if (!alive || paused || !armed || stage != Stage.WAKE) return
        if (afterHeyNova(raw) != null) showOrb()
    }

    /** A final result. Every path out of here either runs a command (which re-arms after the reply) or re-arms now. */
    private fun heard(raw: String) {
        if (!alive || paused || !armed) return
        armed = false
        if (stage == Stage.WAKE) {
            val rest = afterHeyNova(raw)
            if (rest == null) {
                // Speech that is not for Nova, or nothing at all. A partial may have shown the orb: take it down.
                if (raw.isBlank()) misses += 1 else misses = 0
                hideOrb()
                schedule(if (raw.isBlank()) backoff() else 250)
                return
            }
            misses = 0
            turn += 1
            showOrb()
            if (rest.isEmpty()) {
                stage = Stage.COMMAND
                schedule(250)
                return
            }
            finish(rest, turn)
            return
        }
        stage = Stage.WAKE
        if (raw.isBlank()) {
            hideOrb()
            schedule(400)
            return
        }
        misses = 0
        turn += 1
        finish(raw, turn)
    }

    private fun failed(error: Int) {
        if (canceling) {
            canceling = false
            return
        }
        armed = false
        if (!alive || paused) return
        // Nothing usable was heard: drop back to waiting for Hey Nova and take down any orb a partial showed.
        stage = Stage.WAKE
        hideOrb()
        if (preferOffline && error in OFFLINE_UNAVAILABLE) {
            // No on-device model for this language (or it failed): use the online recognizer from now on.
            preferOffline = false
            schedule(300)
            return
        }
        val delay = when (error) {
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                misses += 1
                backoff()
            }
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> 900L
            else -> 450L
        }
        schedule(delay)
    }

    /** 600 ms after the first quiet session, then 1.2 s, 2 s, and at most 3 s. */
    private fun backoff(): Long = when {
        misses <= 1 -> 600L
        misses == 2 -> 1200L
        misses == 3 -> 2000L
        else -> 3000L
    }

    private fun finish(text: String, ticket: Int) {
        stage = Stage.WAKE
        working = true
        listenGen += 1
        holdAwake()
        Assistant.run(applicationContext, text) { spoken ->
            handler.post {
                working = false
                if (!alive) return@post
                if (ticket != turn) {
                    schedule(400)
                    return@post
                }
                speak(spoken, ticket)
            }
        }
    }

    /** Speaks the reply with the mic closed, then hides the orb and listens again. */
    private fun speak(text: String, ticket: Int) {
        val voice = speaker
        if (voice == null || text.isBlank()) {
            doneSpeaking(ticket, ++speakGen)
            return
        }
        speaking = true
        listenGen += 1
        holdAwake()
        val gen = ++speakGen
        voice.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
                handler.post { doneSpeaking(ticket, gen) }
            }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                handler.post { doneSpeaking(ticket, gen) }
            }
            override fun onError(utteranceId: String?, errorCode: Int) {
                handler.post { doneSpeaking(ticket, gen) }
            }
        })
        val result = try {
            voice.speak(text, TextToSpeech.QUEUE_FLUSH, null, "nova")
        } catch (_: Exception) {
            TextToSpeech.ERROR
        }
        if (result != TextToSpeech.SUCCESS) {
            doneSpeaking(ticket, gen)
            return
        }
        // If the speech engine never reports back, listen again anyway.
        handler.postDelayed({ doneSpeaking(ticket, gen) }, 4000L + text.length * 90L)
    }

    private fun doneSpeaking(ticket: Int, gen: Int) {
        if (gen != speakGen) return
        speakGen += 1
        speaking = false
        if (ticket == turn) hideOrb()
        schedule(500)
    }

    private fun schedule(delay: Long) {
        listenGen += 1
        val ticket = listenGen
        if (alive && !paused) holdAwake()
        handler.postDelayed({
            if (!alive || paused || ticket != listenGen) return@postDelayed
            // The reply (or the command) re-arms listening when it finishes.
            if (speaking || working) return@postDelayed
            val speech = recognizer
            if (speech == null) {
                openMic()
                if (recognizer == null) {
                    // No speech recognizer on this phone. Try again later rather than spinning.
                    schedule(30_000)
                } else {
                    schedule(400)
                }
                return@postDelayed
            }
            val listen = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, preferOffline)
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

    /**
     * Keeps the CPU awake between listening sessions so restarts are not delayed while the screen is off.
     * Each call renews a short timeout, so the lock lapses by itself if the loop ever stops.
     */
    private fun holdAwake() {
        try {
            wakeLock?.acquire(AWAKE_MS)
        } catch (_: Exception) {
        }
    }

    private fun releaseAwake() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
    }

    private fun quietCancel() {
        canceling = true
        armed = false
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
        speakGen += 1
        paused = true
        speaking = false
        handler.removeCallbacksAndMessages(null)
        recognizer?.destroy()
        recognizer = null
        speaker?.stop()
        hideOrb()
        releaseAwake()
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

        /** Set when the user taps Stop. Voice then waits for the user to turn Hey Nova on again. */
        const val USER_OFF = "wakeUserOff"
        private const val CHANNEL = "nova"
        private const val AWAKE_MS = 60_000L

        /** Errors that mean the on-device recognizer cannot serve this request. */
        private val OFFLINE_UNAVAILABLE = setOf(
            SpeechRecognizer.ERROR_NETWORK,
            SpeechRecognizer.ERROR_SERVER,
            SpeechRecognizer.ERROR_SERVER_DISCONNECTED,
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE
        )

        fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    }
}

private fun afterHeyNova(raw: String): String? {
    val text = raw.lowercase().replace(Regex("[^a-z ]"), " ").replace(Regex("\\s+"), " ").trim()
    val found = Regex("^hey nova(?:\\s+(.*))?$").find(text) ?: return null
    return found.groupValues.getOrNull(1)?.trim().orEmpty()
}
