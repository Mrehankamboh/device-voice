package com.devicevoice.client

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.ContactsContract
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/** The language Voice listens in, the same four choices as the Windows app. Replies are spoken in English. */
enum class Language(val label: String, val tag: String) {
    AUTO("Auto", "en-US"),
    ENGLISH("English", "en-US"),
    URDU("Urdu", "ur-PK"),
    HINDI("Hindi", "hi-IN");

    fun next(): Language = entries[(ordinal + 1) % entries.size]
}

/** How Voice asks Android's speech recognizer to listen, shared by Hey Nova and the Mic button. */
object Listen {
    private const val LANGUAGE = "language"
    private val detectable = arrayListOf("en-US", "ur-PK", "hi-IN")
    private const val ADDITIONAL_LANGUAGES = "android.speech.extra.EXTRA_ADDITIONAL_LANGUAGES"

    /** Words the recognizer should expect. Contact names are added so "call Usman" is not heard as "call you some". */
    private val commonWords = listOf(
        "Hey Nova", "Nova", "WhatsApp", "YouTube", "Google", "Chrome", "Gmail", "Spotify", "Instagram",
        "Facebook", "notepad", "calculator", "settings", "weather", "volume up", "volume down", "next song",
        "call", "message", "play", "open", "kholo", "chalao", "karo", "bhejo", "mausam"
    )
    private var names: List<String> = emptyList()
    private var namesAt = 0L

    fun language(context: Context): Language {
        val saved = WakeService.prefs(context).getString(LANGUAGE, null)
        return Language.entries.firstOrNull { it.name == saved } ?: Language.AUTO
    }

    fun setLanguage(context: Context, language: Language) {
        WakeService.prefs(context).edit().putString(LANGUAGE, language.name).apply()
    }

    /**
     * A listening request. [command] is true when the user is saying a command (after Hey Nova or
     * with the Mic button): it waits longer through pauses so "call ... Ali" is not cut in half.
     * [onDevice] is true for the phone's on-device recognizer, which does not switch languages mid-session.
     */
    fun intent(context: Context, preferOffline: Boolean, command: Boolean, onDevice: Boolean = false): Intent {
        val language = language(context)
        return Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, language.tag)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language.tag)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, preferOffline)
            if (command) {
                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1200L)
            }
            if (Build.VERSION.SDK_INT >= 33) {
                putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, ArrayList(commonWords + contactNames(context)))
            }
            if (language == Language.AUTO && !onDevice) {
                // Google's online recognizer also listens for these alongside English. Not a public extra:
                // recognizers that do not know it ignore it. Android 14 and later also switch below.
                putStringArrayListExtra(ADDITIONAL_LANGUAGES, arrayListOf("ur-PK", "hi-IN"))
            }
            if (Build.VERSION.SDK_INT >= 34 && language == Language.AUTO && !onDevice) {
                // Let the recognizer notice Urdu or Hindi and switch to it mid-session.
                putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_DETECTION, true)
                putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_DETECTION_ALLOWED_LANGUAGES, detectable)
                putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH, RecognizerIntent.LANGUAGE_SWITCH_BALANCED)
                putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES, detectable)
            }
        }
    }

    /** Every guess in a result bundle, best first. */
    fun guesses(bundle: Bundle?): List<String> {
        return bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.filterNotNull().orEmpty()
    }

    /** Up to 150 contact names, read at most every 10 minutes. Empty without the contacts permission. */
    private fun contactNames(context: Context): List<String> {
        val now = System.currentTimeMillis()
        if (now - namesAt < 10 * 60_000L) return names
        namesAt = now
        if (context.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            names = emptyList()
            return names
        }
        val found = LinkedHashSet<String>()
        try {
            context.contentResolver.query(
                ContactsContract.Contacts.CONTENT_URI,
                arrayOf(ContactsContract.Contacts.DISPLAY_NAME_PRIMARY),
                null,
                null,
                ContactsContract.Contacts.TIMES_CONTACTED + " DESC"
            )?.use { cursor ->
                while (cursor.moveToNext() && found.size < 150) {
                    val name = cursor.getString(0)?.trim().orEmpty()
                    if (name.isNotEmpty() && name.length <= 40) found += name
                }
            }
        } catch (_: Exception) {
        }
        names = found.toList()
        return names
    }
}
