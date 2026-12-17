package com.devicevoice.client

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.provider.ContactsContract
import android.provider.Settings
import android.view.KeyEvent
import org.json.JSONObject
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Instant

object PhoneActions {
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

    fun findContactNumber(context: Context, name: String): String? {
        val uri = ContactsContract.CommonDataKinds.Phone.CONTENT_URI
        val projection = arrayOf(
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER
        )
        val cursor = context.contentResolver.query(uri, projection, null, null, null) ?: return null
        cursor.use {
            var bestNumber: String? = null
            var bestScore = 0
            val nameIndex = it.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
            val numberIndex = it.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
            while (it.moveToNext()) {
                val display = if (nameIndex >= 0) it.getString(nameIndex).orEmpty() else ""
                val number = if (numberIndex >= 0) it.getString(numberIndex).orEmpty() else ""
                if (display.isBlank() || number.isBlank()) continue
                val score = scoreName(display, name)
                if (score > bestScore) {
                    bestScore = score
                    bestNumber = number
                }
            }
            return if (bestScore >= 30) bestNumber else null
        }
    }

    fun openWhatsApp(context: Context): Boolean {
        val packages = context.packageManager
        for (pkg in whatsAppPackages) {
            val launch = packages.getLaunchIntentForPackage(pkg) ?: continue
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(launch)
            return true
        }
        return false
    }

    fun openWhatsAppChat(context: Context, phone: String): Boolean {
        val safe = normalizePhone(phone) ?: return false
        return viewInWhatsApp(context, Uri.parse("https://api.whatsapp.com/send?phone=$safe"))
    }

    private fun viewInWhatsApp(context: Context, uri: Uri): Boolean {
        for (pkg in whatsAppPackages) {
            val intent = Intent(Intent.ACTION_VIEW, uri).setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (intent.resolveActivity(context.packageManager) == null) continue
            context.startActivity(intent)
            return true
        }
        return try {
            context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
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

    fun openWhatsAppText(context: Context, phone: String, message: String): Boolean {
        val safe = normalizePhone(phone) ?: return false
        val uri = Uri.parse("https://api.whatsapp.com/send?phone=$safe&text=${Uri.encode(message)}")
        return viewInWhatsApp(context, uri)
    }

    fun openUrl(context: Context, url: String): Boolean {
        val view = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (url.contains("youtube.com") || url.contains("youtu.be")) view.setPackage("com.google.android.youtube")
        if (url.contains("mail.google.com")) view.setPackage("com.google.android.gm")
        if (url.contains("maps.google.com")) view.setPackage("com.google.android.apps.maps")
        if (url.contains("spotify.com")) view.setPackage("com.spotify.music")
        if (view.resolveActivity(context.packageManager) != null) {
            context.startActivity(view)
            return true
        }
        view.setPackage(null)
        return try {
            context.startActivity(view)
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }

    fun openNamedApp(context: Context, name: String): Boolean {
        if (name.equals("WhatsApp", true)) return openWhatsApp(context)
        if (name.equals("Settings", true)) {
            context.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return true
        }
        if (name.equals("YouTube", true)) return openUrl(context, "https://www.youtube.com")
        val pm = context.packageManager
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val want = name.lowercase()
        val hit = pm.queryIntentActivities(main, 0).firstOrNull { info ->
            val label = info.loadLabel(pm).toString().lowercase()
            label == want || label.contains(want)
        } ?: return false
        val launch = Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .setClassName(hit.activityInfo.packageName, hit.activityInfo.name)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(launch)
        return true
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
        val uri = FileProvider.getUriForFile(context, "com.devicevoice.client.files", file)
        val view = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "text/csv")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(view)
            true
        } catch (_: ActivityNotFoundException) {
            true
        }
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

    fun dial(context: Context, phone: String): Boolean {
        val digits = phone.filter { it.isDigit() || it == '+' }
        if (digits.isBlank()) return false
        val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$digits")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }

    private fun scoreName(display: String, query: String): Int {
        val got = display.lowercase()
        val want = query.lowercase().trim()
        if (got == want) return 100
        if (got.contains(want)) return 80
        val words = want.split(Regex("\\s+")).filter { it.length >= 3 }
        if (words.isEmpty()) return 0
        var score = 0
        for (word in words) {
            val stem = word.take(4)
            if (got.contains(word)) score += 40
            else if (stem.length >= 4 && got.contains(stem)) score += 30
        }
        return score
    }
}
