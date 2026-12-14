package com.devicevoice.client

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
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
import kotlin.concurrent.thread

class MainActivity : AppCompatActivity(), TextToSpeech.OnInitListener {
    private var recognizer: SpeechRecognizer? = null
    private var speaker: TextToSpeech? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        speaker = TextToSpeech(this, this)
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED ||
            checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.READ_CONTACTS), 1)
        }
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

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) speaker?.language = Locale.US
    }

    override fun onDestroy() {
        recognizer?.destroy()
        speaker?.shutdown()
        super.onDestroy()
    }

    private fun runCommand(text: String, reply: TextView) {
        val command = Commands.parse(text)
        if (command is Command.Chat || command is Command.Call || command is Command.WhatsAppMessage) {
            if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS), 1)
            }
        }
        if (command is Command.Play) {
            reply.text = "Working."
            thread {
                val url = try {
                    PhoneActions.youtubeWatch(command.query)
                } catch (_: Exception) {
                    null
                }
                val spoken = when {
                    url == null -> "I couldn't do that."
                    command.query == "popular songs" || command.query.startsWith("__id__") -> "Playing a song on YouTube."
                    else -> "Playing ${command.query} on YouTube."
                }
                runOnUiThread {
                    if (url != null && !PhoneActions.openUrl(this, url)) show(reply, "I couldn't open YouTube.")
                    else show(reply, spoken)
                }
            }
            return
        }
        if (command is Command.Weather || command is Command.Fact) {
            reply.text = "Working."
            thread {
                val spoken = try {
                    online(command)
                } catch (_: Exception) {
                    "I couldn't do that."
                }
                runOnUiThread { show(reply, spoken) }
            }
            return
        }
        show(reply, local(command))
    }

    private fun show(reply: TextView, spoken: String) {
        reply.text = spoken
        speaker?.speak(spoken, TextToSpeech.QUEUE_FLUSH, null, "voice")
    }

    private fun local(command: Command): String {
        return when (command) {
            is Command.Say -> command.text
            Command.OpenWhatsApp -> if (PhoneActions.openWhatsApp(this)) "Opened WhatsApp." else "WhatsApp is not installed."
            is Command.Chat -> openChat(command.who)
            is Command.Call -> placeCall(command.who)
            is Command.WhatsAppMessage -> sendWhatsApp(command.who, command.message)
            is Command.OpenUrl -> if (PhoneActions.openUrl(this, command.url)) "Opened ${command.label}." else "I couldn't open ${command.label}."
            is Command.OpenApp -> if (PhoneActions.openNamedApp(this, command.name)) "Opened ${command.name}." else "I couldn't find ${command.name}."
            is Command.Volume -> {
                PhoneActions.volume(this, command.up)
                if (command.up) "Volume up." else "Volume down."
            }
            Command.Next -> {
                PhoneActions.nextTrack(this)
                "Next song."
            }
            Command.Weather, is Command.Fact, is Command.Play -> "Working."
        }
    }

    private fun online(command: Command): String {
        return when (command) {
            Command.Weather -> PhoneActions.weather()
            is Command.Fact -> PhoneActions.fact(command.query)
            else -> "I couldn't do that."
        }
    }

    private fun sendWhatsApp(who: String, message: String): String {
        val direct = PhoneActions.normalizePhone(who)
        val number = direct ?: PhoneActions.findContactNumber(this, who)
        if (number == null) return "I could not find $who in your contacts."
        return if (PhoneActions.openWhatsAppText(this, number, message)) "Opened WhatsApp for $who." else "WhatsApp is not installed."
    }

    private fun openChat(who: String): String {
        val direct = PhoneActions.normalizePhone(who)
        val number = direct ?: PhoneActions.findContactNumber(this, who)
        if (number == null) return "I could not find $who in your contacts."
        return if (PhoneActions.openWhatsAppChat(this, number)) "Opened the $who chat in WhatsApp." else "WhatsApp is not installed."
    }

    private fun placeCall(who: String): String {
        val direct = PhoneActions.normalizePhone(who)
        val number = direct ?: PhoneActions.findContactNumber(this, who)
        if (number == null) return "I could not find a number for $who."
        return if (PhoneActions.dial(this, number)) "Opening the dialer for $number." else "I could not open the phone dialer."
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
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(this).also { speech ->
            speech.setRecognitionListener(object : RecognitionListener {
                override fun onResults(bundle: Bundle?) {
                    val spoken = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                    if (spoken.isNotBlank()) runCommand(spoken, reply)
                }
                override fun onError(error: Int) {
                    reply.text = "I did not hear that. Hold to talk again, or type."
                }
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            val listen = android.content.Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ur-PK")
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "ur-PK")
            }
            speech.startListening(listen)
        }
    }
}
