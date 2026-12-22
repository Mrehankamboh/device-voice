package com.devicevoice.client

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.provider.Settings
import android.view.KeyEvent
import org.json.JSONObject
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Instant

/** What happened when Voice tried to open another app. */
enum class Opened {
    /** The other app was started. */
    YES,
    /** Android blocks starts from the background here, so a notification asks the user to tap it. */
    TAP,
    /** No app could handle it, or the notification could not be shown either. */
    NO
}

sealed class ContactMatch {
    data class Found(val name: String, val number: String) : ContactMatch()
    data class Ambiguous(val names: List<String>) : ContactMatch()
    data object NoPermission : ContactMatch()
    data object None : ContactMatch()
}

object PhoneActions {
    private const val ACTION_CHANNEL = "nova-actions"
    private const val TAP_NOTIFICATION = 8
    private var tapRequest = 100
    private val whatsAppPackages = listOf("com.whatsapp.w4b", "com.whatsapp")

    fun normalizePhone(raw: String): String? {
        val digits = raw.filter { it.isDigit() }
        val normalized = when {
            digits.length == 11 && digits.startsWith("0") -> "92" + digits.drop(1)
            digits.length == 10 && digits.startsWith("3") -> "92$digits"
            digits.length in 10..15 -> digits
            else -> return null
        }
        return normalized
    }

    /**
     * Finds a contact by spoken name. An exact full name beats a first-name or whole-word match.
     * A piece of another name ("Ali" inside "Salim" or "Natalia") never counts. When different
     * contacts tie, the caller asks which one instead of guessing. Call this off the main thread.
     */
    fun findContact(context: Context, name: String): ContactMatch {
        val want = normalizeName(name)
        if (want.isEmpty()) return ContactMatch.None
        val uri = ContactsContract.CommonDataKinds.Phone.CONTENT_URI
        val projection = arrayOf(
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER
        )
        val cursor = try {
            context.contentResolver.query(uri, projection, null, null, null)
        } catch (_: SecurityException) {
            return ContactMatch.NoPermission
        } ?: return ContactMatch.None
        val best = LinkedHashMap<String, Pair<String, String>>()
        var bestScore = 0
        cursor.use {
            val nameIndex = it.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
            val numberIndex = it.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
            while (it.moveToNext()) {
                val display = if (nameIndex >= 0) it.getString(nameIndex).orEmpty() else ""
                val number = if (numberIndex >= 0) it.getString(numberIndex).orEmpty() else ""
                if (display.isBlank() || number.isBlank()) continue
                val key = normalizeName(display)
                val score = scoreName(key, want)
                if (score == 0 || score < bestScore) continue
                if (score > bestScore) {
                    bestScore = score
                    best.clear()
                }
                // One person with several numbers is still one match: keep the first number.
                if (!best.containsKey(key)) best[key] = display.trim() to number
            }
        }
        return when (best.size) {
            0 -> ContactMatch.None
            1 -> best.values.first().let { (display, number) -> ContactMatch.Found(display, number) }
            else -> ContactMatch.Ambiguous(best.values.map { it.first })
        }
    }

    fun openWhatsApp(context: Context): Opened {
        val packages = context.packageManager
        for (pkg in whatsAppPackages) {
            val launch = packages.getLaunchIntentForPackage(pkg) ?: continue
            return launch(context, launch, "WhatsApp")
        }
        return Opened.NO
    }

    fun openWhatsAppChat(context: Context, phone: String): Opened {
        val safe = normalizePhone(phone) ?: return Opened.NO
        return viewInWhatsApp(context, Uri.parse("https://api.whatsapp.com/send?phone=$safe"))
    }

    private fun viewInWhatsApp(context: Context, uri: Uri): Opened {
        for (pkg in whatsAppPackages) {
            val intent = Intent(Intent.ACTION_VIEW, uri).setPackage(pkg)
            if (intent.resolveActivity(context.packageManager) == null) continue
            return launch(context, intent, "WhatsApp")
        }
        return launch(context, Intent(Intent.ACTION_VIEW, uri), "WhatsApp")
    }

    private fun httpGet(address: String, agent: String): String {
        val connection = URL(address).openConnection() as HttpURLConnection
        connection.setRequestProperty("User-Agent", agent)
        connection.connectTimeout = 8000
        connection.readTimeout = 8000
        connection.inputStream.bufferedReader().use { reader ->
            return reader.readText().take(200_000)
        }
    }

    fun openWhatsAppText(context: Context, phone: String, message: String): Opened {
        val safe = normalizePhone(phone) ?: return Opened.NO
        val uri = Uri.parse("https://api.whatsapp.com/send?phone=$safe&text=${Uri.encode(message)}")
        return viewInWhatsApp(context, uri)
    }

    fun openUrl(context: Context, url: String, label: String): Opened {
        val view = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        if (url.contains("youtube.com") || url.contains("youtu.be")) view.setPackage("com.google.android.youtube")
        if (url.contains("mail.google.com")) view.setPackage("com.google.android.gm")
        if (url.contains("maps.google.com")) view.setPackage("com.google.android.apps.maps")
        if (url.contains("spotify.com")) view.setPackage("com.spotify.music")
        if (view.resolveActivity(context.packageManager) == null) view.setPackage(null)
        return launch(context, view, label)
    }

    fun openNamedApp(context: Context, name: String): Opened {
        if (name.equals("WhatsApp", true)) return openWhatsApp(context)
        if (name.equals("Settings", true)) return launch(context, Intent(Settings.ACTION_SETTINGS), "Settings")
        if (name.equals("YouTube", true)) return openUrl(context, "https://www.youtube.com", "YouTube")
        val pm = context.packageManager
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val want = name.lowercase()
        val hit = pm.queryIntentActivities(main, 0).firstOrNull { info ->
            val label = info.loadLabel(pm).toString().lowercase()
            label == want || label.contains(want)
        } ?: return Opened.NO
        val launch = Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .setClassName(hit.activityInfo.packageName, hit.activityInfo.name)
        return launch(context, launch, name)
    }

    fun volume(context: Context, up: Boolean) {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val direction = if (up) AudioManager.ADJUST_RAISE else AudioManager.ADJUST_LOWER
        repeat(5) {
            audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, AudioManager.FLAG_SHOW_UI)
        }
    }

    fun saveNote(context: Context, detail: String): Boolean {
        val dir = context.getExternalFilesDir(null) ?: return false
        val file = File(dir, "notes.csv")
        if (!file.exists()) file.writeText("time,detail\n")
        val safe = detail.replace("\"", " ").replace("\n", " ").take(180)
        file.appendText("\"${Instant.now()}\",\"$safe\"\n")
        // Showing the file is a bonus; from the background without the overlay permission, skip it.
        if (!canStartDirectly(context)) return true
        val uri = FileProvider.getUriForFile(context, "com.devicevoice.client.files", file)
        val view = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "text/csv")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(view)
        } catch (_: ActivityNotFoundException) {
        }
        return true
    }

    fun nextTrack(context: Context) {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_NEXT))
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_NEXT))
    }

    fun weather(): String {
        val body = httpGet("https://wttr.in/?format=%l:+%C,+%t", "curl/8.0")
        val line = body.trim()
        return if (line.isBlank()) "I couldn't read the weather." else line
    }

    fun fact(query: String): String {
        val title = URLEncoder.encode(query.trim().replace(' ', '_'), "UTF-8")
        val body = httpGet("https://en.wikipedia.org/api/rest_v1/page/summary/$title", "Mozilla/5.0")
        val extract = JSONObject(body).optString("extract")
        if (extract.isBlank()) return "I couldn't find that."
        return extract.take(400)
    }

    fun youtubeWatch(query: String): String {
        if (query.startsWith("__id__") && query.length == 17) {
            return "https://www.youtube.com/watch?v=${query.removePrefix("__id__")}"
        }
        val search = URLEncoder.encode(query, "UTF-8")
        val page = httpGet("https://www.youtube.com/results?search_query=$search", "Mozilla/5.0")
        val id = Regex(""""videoId":"([A-Za-z0-9_-]{11})"""").find(page)?.groupValues?.get(1)
        return if (id == null) "https://www.youtube.com/results?search_query=$search" else "https://www.youtube.com/watch?v=$id"
    }

    fun dial(context: Context, phone: String): Opened {
        val digits = phone.filter { it.isDigit() || it == '+' }
        if (digits.isBlank()) return Opened.NO
        return launch(context, Intent(Intent.ACTION_DIAL, Uri.parse("tel:$digits")), "the phone dialer")
    }

    /** Activities can start from the background only with "Display over other apps" (or from an Activity). */
    fun canStartDirectly(context: Context): Boolean {
        return context is Activity || Settings.canDrawOverlays(context)
    }

    /**
     * Starts [intent] now when Android allows it. From the background without the overlay permission,
     * Android silently drops the start, so a notification asks the user to tap it instead.
     */
    fun launch(context: Context, intent: Intent, label: String): Opened {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (canStartDirectly(context)) {
            return try {
                context.startActivity(intent)
                Opened.YES
            } catch (_: ActivityNotFoundException) {
                Opened.NO
            } catch (_: SecurityException) {
                Opened.NO
            }
        }
        if (intent.resolveActivity(context.packageManager) == null) return Opened.NO
        return if (notifyTap(context, intent, label)) Opened.TAP else Opened.NO
    }

    private fun notifyTap(context: Context, intent: Intent, label: String): Boolean {
        val notifications = NotificationManagerCompat.from(context)
        if (!notifications.areNotificationsEnabled()) return false
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel(ACTION_CHANNEL, "Hey Nova actions", NotificationManager.IMPORTANCE_HIGH)
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
        val request = synchronized(this) { ++tapRequest }
        val pending = PendingIntent.getActivity(
            context,
            request,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val notification = NotificationCompat.Builder(context, ACTION_CHANNEL)
            .setContentTitle("Voice")
            .setContentText("Tap to open $label")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        return try {
            notifications.notify(TAP_NOTIFICATION, notification)
            true
        } catch (_: SecurityException) {
            false
        }
    }

    private fun normalizeName(raw: String): String {
        return raw.lowercase().replace(Regex("[^\\p{L}\\p{N} ]"), " ").replace(Regex("\\s+"), " ").trim()
    }

    /** 100 exact name, 80 the spoken words begin the name (first name), 60 every spoken word is a whole word of it, else 0. */
    private fun scoreName(got: String, want: String): Int {
        if (got.isEmpty()) return 0
        if (got == want) return 100
        val gotWords = got.split(' ')
        val wantWords = want.split(' ')
        if (wantWords.size <= gotWords.size && gotWords.subList(0, wantWords.size) == wantWords) return 80
        if (wantWords.all { it in gotWords }) return 60
        return 0
    }
}
