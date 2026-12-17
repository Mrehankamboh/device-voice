package com.devicevoice.client

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.view.MotionEvent
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import java.util.Locale

class MainActivity : AppCompatActivity(), TextToSpeech.OnInitListener {
    private var recognizer: SpeechRecognizer? = null
    private var speaker: TextToSpeech? = null
    private var askedRuntime = false
    private var askedOverlay = false
    private var askedBattery = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        speaker = TextToSpeech(this, this)
        val message = findViewById<EditText>(R.id.message)
        val reply = findViewById<TextView>(R.id.reply)
        findViewById<Button>(R.id.send).setOnClickListener {
            val text = message.text.toString().trim()
            if (text.isNotEmpty()) runCommand(text, reply)
        }
        findViewById<Button>(R.id.talk).setOnTouchListener { _, event ->
            if (event.action == MotionEvent.ACTION_DOWN) startTalk(reply)
            if (event.action == MotionEvent.ACTION_UP || event.action == MotionEvent.ACTION_CANCEL) recognizer?.stopListening()
            true
        }
    }

    override fun onResume() {
        super.onResume()
        ensureWake()
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) speaker?.language = Locale.US
    }

    override fun onDestroy() {
        recognizer?.destroy()
        speaker?.shutdown()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        ensureWake()
    }

    private fun ensureWake() {
        val needed = mutableListOf<String>()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) needed += Manifest.permission.RECORD_AUDIO
        if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) needed += Manifest.permission.READ_CONTACTS
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            needed += Manifest.permission.POST_NOTIFICATIONS
        }
        val reply = findViewById<TextView>(R.id.reply)
        if (needed.isNotEmpty()) {
            reply.text = "Allow the microphone and notifications. Then Hey Nova works after you leave this screen."
            if (!askedRuntime) {
                askedRuntime = true
                requestPermissions(needed.toTypedArray(), 1)
            }
            return
        }
        startForegroundService(Intent(this, WakeService::class.java))
        if (!Settings.canDrawOverlays(this) && !askedOverlay) {
            askedOverlay = true
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
            return
        }
        val power = getSystemService(POWER_SERVICE) as PowerManager
        if (!power.isIgnoringBatteryOptimizations(packageName) && !askedBattery) {
            askedBattery = true
            try {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            } catch (_: Exception) {
            }
        }
    }

    private fun runCommand(text: String, reply: TextView) {
        reply.text = "Working."
        Assistant.run(this, text) { spoken ->
            runOnUiThread {
                reply.text = spoken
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
        startService(Intent(this, WakeService::class.java).setAction(WakeService.ACTION_PAUSE))
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(this).also { speech ->
            speech.setRecognitionListener(object : RecognitionListener {
                override fun onResults(bundle: Bundle?) {
                    val spoken = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                    if (spoken.isNotBlank()) runCommand(spoken, reply)
                    resumeWake()
                }
                override fun onError(error: Int) {
                    reply.text = "I did not hear that. Hold to talk again, or type."
                    resumeWake()
                }
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            val listen = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            }
            speech.startListening(listen)
        }
    }

    private fun resumeWake() {
        startService(Intent(this, WakeService::class.java).setAction(WakeService.ACTION_RESUME))
    }
}
