package com.devicevoice.client

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import android.view.Gravity
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import java.util.Locale

/**
 * Hey Nova, always on. A microphone foreground service keeps Android's speech recognizer listening
 * in short sessions, back to back, and runs what follows the wake phrase.
 *
 * The phone's on-device recognizer is used when it has one: it needs no network, makes no start beep
 * and answers faster. Voice falls back to the online recognizer when the on-device one cannot serve
 * the chosen language.
 */
class WakeService : Service(), TextToSpeech.OnInitListener {
    private val handler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var speaker: TextToSpeech? = null
    private var chime: ToneGenerator? = null
    private var orb: OrbitView? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var alive = false
    private var paused = false
    private var foreground = false
    private var stage = Stage.WAKE
    private var turn = 0
    private var canceling = false
    private var armed = false
    private var listenGen = 0

    /** Counts listening sessions, so the watchdog only acts on the session it was set for. */
    private var sessionGen = 0

    /** True while a reply is being spoken. The mic stays closed so it does not hear its own voice. */
    private var speaking = false
    private var speakGen = 0

    /** True while a command runs. Listening restarts after its reply is spoken. */
    private var working = false

    /** Quiet sessions in a row. Restarts wait a little longer after many, but never long enough to miss Hey Nova. */
    private var misses = 0

    /** Errors in a row without a single result. Too many from the on-device recognizer switches to the online one. */
    private var failures = 0

    /** Technical errors while waiting for a command after Hey Nova. A couple are retried before giving up. */
    private var commandRetries = 0

    /** Use the phone's on-device recognizer. Turned off when it cannot serve this language. */
    private var onDevice = true

    /** Ask the online recognizer for offline results first. Turned off when the phone has no offline model. */
    private var preferOffline = true

    /** Which recognizer is open now, so a switch reopens it. */
    private var openedOnDevice = false

    /** True while Voice asks the on-device recognizer whether it has a model for the chosen language. */
    private var checking = false

    /** The latest partial result of this session that is worth acting on: Hey Nova, or a command. */
    private var settleText = ""
    private val settle = Runnable { settleNow() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = this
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
        val wasAlive = alive
        alive = true
        paused = false
        prefs(this).edit().putBoolean(WAKE, true).apply()
        if (recognizer == null) openMic()
        // Opening Voice again must not cut off a command that is being heard or run.
        if (!wasAlive || (!armed && !speaking && !working)) schedule(200)
        return START_STICKY
    }

    // Swiping Voice away from recent apps leaves this foreground service running, so nothing is
    // restarted here. Starting it again from the background is refused on Android 14 and later.

    override fun onDestroy() {
        if (running === this) running = null
        alive = false
        foreground = false
        handler.removeCallbacksAndMessages(null)
        recognizer?.destroy()
        recognizer = null
        hideOrb()
        releaseAwake()
        speaker?.shutdown()
        chime?.release()
        chime = null
        super.onDestroy()
    }

    private fun startInForeground(): Boolean {
        if (foreground) return true
        try {
            val notification = notification(IDLE_TEXT)
            if (Build.VERSION.SDK_INT >= 30) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            foreground = true
            return true
        } catch (_: Exception) {
            // Android refused a microphone service right now: Voice was restarted in the background,
            // or the microphone permission is missing. Ask for one tap instead of failing silently.
            alive = false
            BootReceiver.askToTurnOn(this)
            stopSelf()
            return false
        }
    }

    private fun notification(text: String): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel(CHANNEL, "Hey Nova", NotificationManager.IMPORTANCE_LOW)
            channel.setSound(null, null)
            channel.setShowBadge(false)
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
        return NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("Voice")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(open)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stop)
            .build()
    }

    /** What the notification says: waiting for Hey Nova, listening to a command, or working on it. */
    private var shownText = IDLE_TEXT

    private fun showState(text: String) {
        if (!foreground || text == shownText) return
        shownText = text
        try {
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(text))
        } catch (_: Exception) {
        }
    }

    private fun openMic() {
        recognizer?.destroy()
        recognizer = null
        val useOnDevice = onDevice && Build.VERSION.SDK_INT >= 31 && onDeviceAvailable()
        val speech = try {
            when {
                useOnDevice -> SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
                SpeechRecognizer.isRecognitionAvailable(this) -> SpeechRecognizer.createSpeechRecognizer(this)
                // No default recognizer is set on this phone: use any installed one, Google's first.
                else -> recognitionService()?.let { SpeechRecognizer.createSpeechRecognizer(this, it) }
            }
        } catch (_: Exception) {
            if (useOnDevice) {
                // The on-device recognizer could not be created: open the online one right away.
                onDevice = false
                openMic()
                return
            }
            null
        } ?: return
        openedOnDevice = useOnDevice
        log(if (useOnDevice) "opened on-device recognizer" else "opened online recognizer")
        speech.setRecognitionListener(object : RecognitionListener {
            override fun onResults(bundle: Bundle?) = heard(Listen.guesses(bundle))
            override fun onPartialResults(bundle: Bundle?) = partial(Listen.guesses(bundle).firstOrNull().orEmpty())
            override fun onError(error: Int) = failed(error)
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        recognizer = speech
        if (useOnDevice && Build.VERSION.SDK_INT >= 33) checkOnDevice(speech)
    }

    /**
     * Some phones report on-device recognition but have no model for the chosen language. Their
     * sessions then never end, and Hey Nova stays deaf. Asking first avoids that: without an
     * installed model, Voice uses the online recognizer.
     */
    private fun checkOnDevice(speech: SpeechRecognizer) {
        if (Build.VERSION.SDK_INT < 33) return
        val tag = Listen.language(this).tag
        val giveUp = {
            checking = false
            if (recognizer === speech) {
                onDevice = false
                openMic()
                schedule(RESTART_MS)
            }
        }
        checking = true
        try {
            speech.checkRecognitionSupport(
                Listen.intent(this, preferOffline = true, command = false, onDevice = true),
                mainExecutor,
                object : RecognitionSupportCallback {
                    override fun onSupportResult(support: RecognitionSupport) {
                        val installed = support.installedOnDeviceLanguages.any { it.equals(tag, ignoreCase = true) }
                        log(if (installed) "on-device model for $tag installed" else "no on-device model for $tag, using online")
                        if (!installed) {
                            giveUp()
                            return
                        }
                        checking = false
                        if (recognizer === speech) schedule(RESTART_MS)
                    }

                    override fun onError(error: Int) {
                        log("on-device support check failed: $error, using online")
                        giveUp()
                    }
                }
            )
        } catch (_: Exception) {
            giveUp()
        }
    }

    private fun onDeviceAvailable(): Boolean {
        return try {
            Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
        } catch (_: Exception) {
            false
        }
    }

    /** An installed speech recognition service, Google's first, for phones with no default set. */
    private fun recognitionService(): ComponentName? {
        val found = try {
            packageManager.queryIntentServices(Intent(RecognitionService.SERVICE_INTERFACE), 0)
        } catch (_: Exception) {
            emptyList()
        }
        val services = found.mapNotNull { info -> info.serviceInfo?.let { ComponentName(it.packageName, it.name) } }
        return services.firstOrNull { it.packageName.startsWith("com.google.") } ?: services.firstOrNull()
    }

    /**
     * Partial results show the orb as soon as the wake phrase starts. They never run a command on
     * their own: "Hey Nova call Ali" may still be growing into "... on WhatsApp". But once the words
     * stop changing for a moment, the session is ended so the final result comes now. Android's
     * recognizer can otherwise wait many seconds (in a noisy room, until the watchdog) before it
     * decides the speaker has finished, which made Hey Nova answer half a minute late.
     */
    private fun partial(raw: String) {
        if (!alive || paused || !armed || speaking || working) return
        val text = raw.trim()
        if (text.isEmpty() || text == settleText) return
        val wait = if (stage == Stage.WAKE) {
            val rest = Hearing.afterWake(text) ?: return
            showOrb()
            if (rest.isEmpty()) WAKE_SETTLE_MS else COMMAND_SETTLE_MS
        } else {
            COMMAND_SETTLE_MS
        }
        settleText = text
        handler.removeCallbacks(settle)
        handler.postDelayed(settle, wait)
    }

    /** The speaker paused after Hey Nova or a command: ask the recognizer for its final result. */
    private fun settleNow() {
        if (!alive || paused || !armed || speaking || working) return
        log("pause after speech, ending the session")
        try {
            recognizer?.stopListening()
        } catch (_: Exception) {
        }
    }

    private fun clearSettle() {
        handler.removeCallbacks(settle)
        settleText = ""
    }

    /**
     * A final result: every guess the recognizer made, best first. Every path out of here either
     * runs a command (which re-arms after the reply) or re-arms now.
     */
    private fun heard(found: List<String>) {
        if (!alive || paused || !armed || speaking || working) return
        // A session ended early can come back empty: what the partial results heard still counts.
        val guesses = if (found.all { it.isBlank() } && settleText.isNotEmpty()) listOf(settleText) else found
        clearSettle()
        armed = false
        sessionGen += 1
        failures = 0
        val silent = guesses.all { it.isBlank() }
        log("result in ${stage.name}: ${guesses.size} guesses", guesses.joinToString(" | "))
        if (stage == Stage.WAKE) {
            val rest = Hearing.wakeCommand(guesses)
            if (rest == null) {
                // Speech that is not for Nova, or nothing at all. A partial may have shown the orb: take it down.
                if (silent) misses += 1 else misses = 0
                hideOrb()
                schedule(if (silent) backoff() else RESTART_MS)
                return
            }
            misses = 0
            turn += 1
            log("wake phrase heard", rest)
            showOrb()
            if (rest.isEmpty()) {
                // Hey Nova alone: chime like Siri, then listen for the command.
                stage = Stage.COMMAND
                commandRetries = 0
                showState("Listening…")
                awake()
                schedule(CHIME_MS)
                return
            }
            awake()
            finish(rest, turn)
            return
        }
        stage = Stage.WAKE
        if (silent) {
            hideOrb()
            showState(IDLE_TEXT)
            schedule(RESTART_MS)
            return
        }
        misses = 0
        turn += 1
        finish(Hearing.pick(guesses), turn)
    }

    private fun failed(error: Int) {
        if (canceling) {
            canceling = false
            return
        }
        val pending = settleText
        if (pending.isNotEmpty() && armed && error in SETTLE_ERRORS && !speaking && !working) {
            // The session was ended after a pause and the recognizer gave no final result.
            // The partial result already held Hey Nova or the command, so use it.
            log("no final result, using the partial one")
            heard(listOf(pending))
            return
        }
        clearSettle()
        armed = false
        sessionGen += 1
        log("error $error in ${stage.name}")
        // A late error from a cancelled session must not touch a command that is running or being spoken.
        if (!alive || paused || speaking || working) return
        if (stage == Stage.COMMAND && error in REOPEN_ERRORS && commandRetries < 2) {
            // The recognizer refused the command session (it can, right after the wake phrase session).
            // The user is still talking to Nova: open a new recognizer and keep waiting for the command.
            commandRetries += 1
            openMic()
            schedule(300)
            return
        }
        // Nothing usable was heard: drop back to waiting for Hey Nova and take down any orb a partial showed.
        val wasCommand = stage == Stage.COMMAND
        stage = Stage.WAKE
        hideOrb()
        showState(IDLE_TEXT)
        if (wasCommand && error in QUIET_ERRORS) {
            // Hey Nova, then nothing: say so, the way Siri does, instead of going quiet.
            speak("I didn't catch that.", turn)
            return
        }
        if (error !in QUIET_ERRORS) failures += 1
        if (openedOnDevice && (error in ON_DEVICE_UNAVAILABLE || failures >= 3)) {
            // The on-device recognizer cannot serve this language (or keeps failing): go online from now on.
            onDevice = false
            failures = 0
            openMic()
            schedule(RESTART_MS)
            return
        }
        if (!openedOnDevice && preferOffline && error in OFFLINE_UNAVAILABLE) {
            // No offline model for this language: ask the online recognizer for online results from now on.
            preferOffline = false
            schedule(RESTART_MS)
            return
        }
        if (error in REOPEN_ERRORS) {
            // The recognizer is stuck or lost its connection: a new one fixes it.
            openMic()
        }
        val delay = when (error) {
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                misses += 1
                backoff()
            }
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> 600L
            // The microphone permission was taken away: retrying every half second would only drain the battery.
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> 30_000L
            // The recognizer asked Voice to slow down.
            SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> 5_000L
            // The network is down and there is no offline model: try again soon, then less often.
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> if (failures < 5) 1_000L else 5_000L
            else -> 400L
        }
        schedule(delay)
    }

    /** Short gaps, so a Hey Nova said between two sessions is rarely missed: at most 0.8 s after a long quiet spell. */
    private fun backoff(): Long = when {
        misses <= 3 -> RESTART_MS
        misses <= 10 -> 500L
        else -> 800L
    }

    private fun finish(text: String, ticket: Int) {
        stage = Stage.WAKE
        working = true
        listenGen += 1
        holdAwake()
        log("running command", text)
        showState("Working…")
        Assistant.run(applicationContext, text) { spoken ->
            handler.post {
                working = false
                if (!alive) return@post
                if (ticket != turn) {
                    showState(IDLE_TEXT)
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
        log("speaking reply", text)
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
        showState(IDLE_TEXT)
        log("reply done, listening again")
        schedule(500)
    }

    private fun schedule(delay: Long) {
        listenGen += 1
        val ticket = listenGen
        if (alive && !paused) holdAwake()
        handler.postDelayed({
            if (!alive || paused || ticket != listenGen) return@postDelayed
            // The reply (or the command) re-arms listening when it finishes.
            if (speaking || working || checking) return@postDelayed
            if (recognizer == null || openedOnDevice != (onDevice && onDeviceAvailable())) openMic()
            val speech = recognizer
            if (speech == null) {
                // No speech recognizer on this phone. Try again later rather than spinning.
                schedule(30_000)
                return@postDelayed
            }
            val command = stage == Stage.COMMAND
            val listen = Listen.intent(this, preferOffline || openedOnDevice, command, openedOnDevice)
            clearSettle()
            try {
                armed = true
                speech.startListening(listen)
                watch(++sessionGen, if (command) COMMAND_WATCHDOG_MS else WAKE_WATCHDOG_MS)
            } catch (_: Exception) {
                armed = false
                recognizer?.destroy()
                recognizer = null
                schedule(800)
            }
        }, delay)
    }

    /**
     * Some recognizers stop calling back after an error or a network change, and Hey Nova would stay
     * deaf until the phone restarts. If a session has not ended in time, a new recognizer takes over.
     */
    private fun watch(session: Int, timeout: Long) {
        handler.postDelayed({
            if (!alive || paused || !armed || session != sessionGen || speaking || working) return@postDelayed
            log("watchdog: session stuck, new recognizer")
            // A stuck on-device recognizer is likely to get stuck again: use the online one from now on.
            if (openedOnDevice) onDevice = false
            quietCancel()
            stage = Stage.WAKE
            hideOrb()
            showState(IDLE_TEXT)
            openMic()
            schedule(RESTART_MS)
        }, timeout)
    }

    /** The Siri moment: a short chime and a tap of vibration when Hey Nova is heard. */
    private fun awake() {
        try {
            val tone = chime ?: ToneGenerator(AudioManager.STREAM_NOTIFICATION, 70).also { chime = it }
            tone.startTone(ToneGenerator.TONE_PROP_ACK, 150)
        } catch (_: Exception) {
        }
        try {
            val vibrator = getSystemService(Vibrator::class.java)
            if (Build.VERSION.SDK_INT >= 26) {
                vibrator?.vibrate(VibrationEffect.createOneShot(40, VibrationEffect.DEFAULT_AMPLITUDE))
            }
        } catch (_: Exception) {
        }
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
        clearSettle()
        canceling = true
        armed = false
        sessionGen += 1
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
        sessionGen += 1
        paused = true
        speaking = false
        handler.removeCallbacksAndMessages(null)
        recognizer?.destroy()
        recognizer = null
        speaker?.stop()
        hideOrb()
        releaseAwake()
        foreground = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    /** Handles words passed in by [HearReceiver] as if the recognizer had just heard them. */
    private fun simulate(guesses: List<String>) {
        if (!alive || paused || speaking || working) return
        log("test words passed in")
        quietCancel()
        // A new recognizer, so the cancelled session cannot report back late.
        openMic()
        armed = true
        heard(guesses)
    }

    /**
     * Listening events go to the log under the tag Nova. What was heard is added only after
     * "adb shell setprop log.tag.Nova DEBUG", so it never sits in the log by default.
     */
    private fun log(event: String, heard: String? = null) {
        if (heard != null && Log.isLoggable(TAG, Log.DEBUG)) Log.d(TAG, "$event: $heard") else Log.i(TAG, event)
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
        private const val TAG = "Nova"
        private const val NOTIFICATION_ID = 7
        private const val IDLE_TEXT = "Listening for Hey Nova"
        private const val AWAKE_MS = 60_000L

        /** Gap between two listening sessions. */
        private const val RESTART_MS = 150L

        /** Wait after the chime, so the mic does not hear it as the start of the command. */
        private const val CHIME_MS = 350L

        /** A session that has not ended after this long is stuck. */
        private const val WAKE_WATCHDOG_MS = 12_000L
        private const val COMMAND_WATCHDOG_MS = 12_000L

        /** A pause this long after "Hey Nova" alone ends the session, like Siri's chime right after the wake phrase. */
        private const val WAKE_SETTLE_MS = 700L

        /** A pause this long after a command ends the session. Long enough for "call ... Ali". */
        private const val COMMAND_SETTLE_MS = 1_300L

        /** Errors that can follow an early stop. What the partial result heard is used instead. */
        private val SETTLE_ERRORS = setOf(
            SpeechRecognizer.ERROR_NO_MATCH,
            SpeechRecognizer.ERROR_SPEECH_TIMEOUT,
            SpeechRecognizer.ERROR_CLIENT
        )

        /** Errors that only mean nobody spoke. */
        private val QUIET_ERRORS = setOf(SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT)

        /** Errors after which the recognizer is replaced with a new one. */
        private val REOPEN_ERRORS = setOf(
            SpeechRecognizer.ERROR_CLIENT,
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY,
            SpeechRecognizer.ERROR_SERVER_DISCONNECTED,
            SpeechRecognizer.ERROR_AUDIO
        )

        /** Errors that mean the online recognizer has no offline model for this request. */
        private val OFFLINE_UNAVAILABLE = setOf(
            SpeechRecognizer.ERROR_NETWORK,
            SpeechRecognizer.ERROR_SERVER,
            SpeechRecognizer.ERROR_SERVER_DISCONNECTED,
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE
        )

        /** Errors that mean the on-device recognizer cannot serve this language. */
        private val ON_DEVICE_UNAVAILABLE = setOf(
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE,
            SpeechRecognizer.ERROR_SERVER,
            SpeechRecognizer.ERROR_CANNOT_CHECK_SUPPORT
        )

        fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        private var running: WakeService? = null

        /** Passes test words to the running Hey Nova service. See [HearReceiver]. */
        fun hear(guesses: List<String>) {
            val service = running ?: return
            service.handler.post { service.simulate(guesses) }
        }
    }
}
