package com.devicevoice.client

import java.net.URLEncoder
import java.text.DateFormat
import java.util.Date

sealed class Command {
    data class Say(val text: String) : Command()
    data object OpenWhatsApp : Command()
    data class Chat(val who: String) : Command()
    data class Call(val who: String) : Command()
    data class WhatsAppMessage(val who: String, val message: String) : Command()
    data class OpenUrl(val url: String, val label: String) : Command()
    data class OpenApp(val name: String) : Command()
    data class Volume(val up: Boolean) : Command()
    /** [place] is the city asked about, or empty for where the phone is. */
    data class Weather(val place: String) : Command()
    data class Fact(val query: String) : Command()
    data class Play(val query: String) : Command()
    data class Excel(val detail: String) : Command()
    data object Next : Command()
}

object Commands {
    private const val FALLBACK = "I can open apps, play a YouTube song, call a contact, open a WhatsApp chat, tell the weather, and answer a short fact."
    private const val LISTENING = "I'm listening."

    private val sites = listOf(
        Regex("(?i)\\bgoogle maps\\b|\\bmaps\\b") to ("https://maps.google.com" to "Maps"),
        Regex("(?i)\\byoutube\\b|یوٹیوب") to ("https://www.youtube.com" to "YouTube"),
        Regex("(?i)\\bgmail\\b") to ("https://mail.google.com" to "Gmail"),
        Regex("(?i)\\bwhatsapp\\b") to ("whatsapp://open" to "WhatsApp"),
        Regex("(?i)\\bspotify\\b") to ("https://open.spotify.com" to "Spotify"),
        Regex("(?i)\\bgoogle\\b|گوگل") to ("https://www.google.com" to "Google"),
        Regex("(?i)\\bfacebook\\b") to ("https://www.facebook.com" to "Facebook"),
        Regex("(?i)\\binstagram\\b") to ("https://www.instagram.com" to "Instagram"),
        Regex("(?i)\\bgithub\\b") to ("https://github.com" to "GitHub")
    )
    private val apps = listOf(
        Regex("(?i)\\b(notepad|note pad)\\b|نوٹ\\s*پیڈ") to "Notepad",
        Regex("(?i)\\b(calculator|calc)\\b|کیلکولیٹر") to "Calculator",
        Regex("(?i)\\bchrome\\b|کروم") to "Chrome",
        Regex("(?i)\\bedge\\b|ایج") to "Edge",
        Regex("(?i)\\bsettings\\b|سیٹنگ") to "Settings",
        Regex("(?i)\\b(file explorer|explorer|files)\\b|ایکسپلورر") to "Files"
    )

    fun parse(text: String): Command {
        val raw = Heard.clean(text)
        if (raw.isBlank()) return Command.Say(LISTENING)
        val watch = Regex("youtube\\.com/watch\\?v=([A-Za-z0-9_-]{11})", RegexOption.IGNORE_CASE).find(raw)
        if (watch != null) return Command.Play("__id__${watch.groupValues[1]}")
        // Alarms, the torch, settings and screen control come first: "7 baje alarm" must not be read as "what time is it".
        DeviceCommands.match(raw)?.let { return it }
        if (Regex("(?i)\\b(time|waqt|baje)\\b|kitne baj|baj gaye|وقت|بجے|بج گئے").containsMatchIn(raw)) {
            val clock = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date())
            return Command.Say("The time is $clock.")
        }
        if (Regex("(?i)\\b(date|tareekh|tarikh)\\b|(?:kya|kaun sa|kon sa|konsa) din hai|تاریخ|تاریک|کیا دن|کون سا دن").containsMatchIn(raw)) {
            val day = DateFormat.getDateInstance(DateFormat.FULL).format(Date())
            return Command.Say("Today is $day.")
        }
        val excel = Regex("(?i)^(?:add|put|save|write)\\s+(.+?)\\s+(?:in|into|to)\\s+excel$").find(raw)
        if (excel != null) return Command.Excel(excel.groupValues[1].trim().take(180))
        if (Regex("(?i)\\b(who are you|tum kaun|aap kaun)\\b|تم کون|آپ کون").containsMatchIn(raw)) {
            return Command.Say("I'm your voice assistant on this phone. I can open apps, play a YouTube song, call a contact, open a WhatsApp chat, tell the weather, and answer a short fact.")
        }
        if (Regex("(?i)\\b(weather|mausam|forecast|temperature)\\b|موسم|मौसम").containsMatchIn(raw)) return Command.Weather(weatherPlace(raw))
        if (isNext(raw)) return Command.Next
        matchPlay(raw)?.let { return Command.Play(it) }
        if (!Regex("(?i)\\b(song|gaana|gana|youtube|music)\\b").containsMatchIn(raw)) {
            digits(raw)?.let { return Command.Call(it) }
            chatName(raw)?.let { return Command.Chat(it) }
            whatsAppMessage(raw)?.let { return it }
            callName(raw)?.let { return Command.Call(it) }
        }
        matchSite(raw)?.let { return it }
        matchWebsite(raw)?.let { return it }
        val search = Regex("(?i)^(?:google|search)\\s+(.+)$").find(raw)
        if (search != null) {
            val query = search.groupValues[1].replace(Regex("[?.!]"), "").trim().take(160)
            if (query.isNotEmpty()) {
                return Command.OpenUrl("https://www.google.com/search?q=${URLEncoder.encode(query, "UTF-8")}", "Google")
            }
        }
        matchFact(raw)?.let { return Command.Fact(it) }
        val volumeWord = Regex("(?i)\\b(volume|awaaz|awaz)\\b|والیوم|آواز").containsMatchIn(raw)
        if (volumeWord && Regex("(?i)\\b(up|barha|zyada|increase)\\b|بڑھا|زیادہ").containsMatchIn(raw)) return Command.Volume(true)
        if (volumeWord && Regex("(?i)\\b(down|kam|decrease|lower)\\b|کم کرو|کم کر").containsMatchIn(raw)) return Command.Volume(false)
        matchOpen(raw)?.let { return Command.OpenApp(it) }
        return Command.Say(FALLBACK)
    }

    /** Words around a city name in a weather question. What is left is the place. */
    private val notPlace = Regex(
        "(?<![\\p{L}'])(?:" + listOf(
            "weather", "mausam", "forecast", "temperature", "report", "update", "outside", "like", "currently", "current",
            "what", "whats", "what's", "how", "hows", "how's", "is", "isn't", "it", "it's", "its", "the", "a", "an",
            "tell", "me", "about", "please", "give", "show", "check", "can", "you", "my", "city", "here", "there",
            "in", "of", "at", "for", "today", "todays", "today's", "now", "right", "tomorrow", "this", "week", "weekend",
            "going", "to", "be", "will", "nova", "hey", "hi", "ok", "okay", "aaj", "kal", "ka", "ki", "ke", "kaisa", "kesa",
            "kaise", "kya", "hai", "hain", "batao", "bata", "bataen"
        ).joinToString("|") + ")(?![\\p{L}'])"
    )

    /** Cities said in Urdu script, so "لاہور کا موسم" asks about Lahore. */
    private val urduCities = mapOf(
        "لاہور" to "lahore", "کراچی" to "karachi", "اسلام آباد" to "islamabad", "راولپنڈی" to "rawalpindi",
        "فیصل آباد" to "faisalabad", "ملتان" to "multan", "پشاور" to "peshawar", "کوئٹہ" to "quetta"
    )

    /** The city in "weather of Lahore" or "Karachi ka mausam". Empty means where the phone is. */
    fun weatherPlace(raw: String): String {
        var text = raw.lowercase()
        for ((urdu, latin) in urduCities) text = text.replace(urdu, " $latin ")
        return text
            .replace(Regex("[^\\p{L}\\p{N}' ]"), " ")
            .replace(notPlace, " ")
            .replace(Regex("[^a-z \\-]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
            .take(40)
    }

    /** True when [text] is a command Voice knows, not the "I can open apps..." fallback. */
    fun understands(text: String): Boolean {
        val command = parse(text)
        return !(command is Command.Say && (command.text == FALLBACK || command.text == LISTENING))
    }

    private fun isNext(raw: String): Boolean {
        if (Regex("(?i)^(?:change|badlo)\\s+(?:the\\s+)?(?:song|gaana|gana)\\s+\\S+").containsMatchIn(raw)) return false
        return Regex("(?i)^(?:next|agla|agli|dusra|dosra|change|badlo|skip)(?:\\s+(?:the\\s+)?(?:song|gaana|gana|music))?$").matches(raw) ||
            Regex("(?i)^(?:next song|agla gaana|agla gana|dusra song|dusra gaana|song change|gaana badlo|song badlo)$").matches(raw) ||
            Regex("اگلا گانا|دوسرا گانا|گانا بدل|अगला गाना|गाना बदलो").containsMatchIn(raw)
    }

    private fun matchPlay(raw: String): String? {
        val named = Regex("(?i)^(?:change|badlo)\\s+(?:the\\s+)?(?:song|gaana|gana)\\s+(?:to\\s+)?(.+)$").find(raw)
        if (named != null) {
            val name = named.groupValues[1].replace(Regex("[?.!]"), "").trim()
            if (name.isNotEmpty() && !Regex("(?i)^(?:song|gaana|gana|music)$").matches(name)) return name.take(80)
        }
        if (Regex("(?i)song play").containsMatchIn(raw)) return "popular songs"
        if (
            Regex("(?i)^(?:please\\s+)?(?:play|chalao|bajao|baja)\\s+(?:a\\s+|the\\s+)?(?:song|gaana|gana|music)(?:\\s+on\\s+youtube)?$").matches(raw) ||
            Regex("(?i)^(?:song|gaana|gana|music)\\s+(?:play|chalao|bajao)(?:\\s+karo)?$").matches(raw) ||
            Regex("گانا\\s*چلا|گانا\\s*بجا|کوئ?ی\\s*بھی\\s*(?:گانا|سانگ|سنگ)").containsMatchIn(raw)
        ) {
            return "popular songs"
        }
        if (Regex("(?i)\\b(play|chalao|bajao)\\b").containsMatchIn(raw) && Regex("(?i)\\b(song|gaana|gana|music|youtube)\\b").containsMatchIn(raw)) {
            val name = raw
                .replace(Regex("(?i)\\b(please|now|just|play|chalao|bajao|karo|kardo|song|gaana|gana|music|on|youtube|a|an|the|any|some|koi|bhi|ko|par)\\b"), " ")
                .replace(Regex("[?.!۔؟]"), " ")
                .replace(Regex("\\s+"), " ")
                .trim()
            return name.take(80).ifBlank { "popular songs" }
        }
        val direct = Regex("(?i)^(?:please\\s+)?play\\s+(.+)$").find(raw) ?: return null
        val name = direct.groupValues[1]
            .replace(Regex("(?i)\\b(song|on youtube|please|any|some|now)\\b"), " ")
            .replace(Regex("[?.!۔؟]"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (name.isEmpty() || Regex("(?i)^(?:song|gaana|music)$").matches(name)) return "popular songs"
        if (name.length > 80) return null
        return name
    }

    private fun digits(raw: String): String? {
        if (!Regex("(?i)\\b(call|dial|phone)\\b").containsMatchIn(raw)) return null
        val only = raw.replace(Regex("[^\\d]"), "")
        if (only.length !in 10..15) return null
        return only
    }

    private fun chatName(line: String): String? {
        val tidy = line.replace(Regex("[?.!]"), " ").replace(Regex("\\s+"), " ").trim()
        var chunk = match(
            tidy,
            "(?i)^(?:please\\s+)?(?:write|type|search|likho|likh)\\s+(.+?)\\s+(?:of|in|on|into|mein|main|me)\\s+(?:the\\s+)?whatsapp(?:\\s+search(?:\\s+bar)?)?$",
            "(?i)^(.+?)\\s+(?:of|in|on|into)\\s+(?:the\\s+)?whatsapp\\s+search(?:\\s+bar)?$",
            "(?i)^(?:please\\s+)?open\\s+(?:the\\s+)?(.+?)\\s+chat(?:\\s+in\\s+whatsapp)?$",
            "(?i)^(?:please\\s+)?open\\s+(?:the\\s+)?(.+?)\\s+(?:in|on)\\s+whatsapp$",
            "(?i)^chat\\s+with\\s+(.+)$",
            "(?i)^whatsapp\\s+(?:pe|par|per|pay\\s+)?(.+?)\\s+(?:ki\\s+)?chat(?:\\s+kholo)?$",
            "(?i)^(.+?)\\s+ki\\s+(?:whatsapp\\s+)?chat\\s+kholo$",
            "(?i)^whatsapp\\s+(?:mein|main|me|par|pe)\\s+(.+?)\\s+(?:dhundo|kholo|likho|search karo)$"
        )
        if (chunk.isNullOrBlank() && Regex("(?i)\\blikho$").containsMatchIn(tidy) && Regex("(?i)\\bwhatsapp\\b").containsMatchIn(tidy)) {
            chunk = tidy.replace(Regex("(?i)^whatsapp\\s+"), "").replace(Regex("(?i)\\blikho$"), "")
        }
        if (chunk.isNullOrBlank()) return null
        val name = chunk
            .replace(Regex("(?i)\\b(the|a|an|chat|chats|in|on|of|into|whatsapp|please|ki|ka|ke|mein|main|me|search|bar|bahar|baahar|likho|likh|type|write|kholo|open|k)\\b"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (name.isEmpty() || name.length > 80 || name.equals("whatsapp", true)) return null
        return name
    }

    private fun whatsAppMessage(raw: String): Command.WhatsAppMessage? {
        val found = Regex("(?i)^(.+?)\\s+ko\\s+whatsapp\\s+(?:(?:pe|par|per|pay)\\s+)?(.+)$").find(raw)
            ?: Regex("(?i)^whatsapp\\s+(?:(?:pe|par|per|pay)\\s+)?(.+?)\\s+ko\\s+(.+)$").find(raw)
            ?: Regex("(?i)^(?:message|text)\\s+(.+?)\\s+(?:on\\s+whatsapp|whatsapp)\\s+(.+)$").find(raw)
            ?: return null
        val who = found.groupValues[1].replace(Regex("(?i)\\b(please|message|whatsapp)\\b"), " ").replace(Regex("\\s+"), " ").trim()
        val message = found.groupValues[2]
            .replace(Regex("(?i)^(?:saying|say|that|message|likho|bhejo|karo)\\s+"), "")
            .replace(Regex("(?i)\\s+\\b(bhejo|likho)$"), "")
            .trim()
        if (who.isEmpty() || message.isEmpty()) return null
        return Command.WhatsAppMessage(who, message.take(400))
    }

    private fun callName(line: String): String? {
        val who = match(
            line,
            "(?i)^(?:please\\s+)?(?:call|dial|phone)\\s+(.+)$",
            "(?i)^(.+?)\\s+ko\\s+(?:call|phone|dial)\\s+karo$",
            "(?i)^(.+?)\\s+ko\\s+phone\\s+lagao$",
            "(?i)^(.+?)\\s+dial\\s+karo$",
            "(?i)^(.+?)\\s+(?:call|phone)\\s+karo$"
        ) ?: return null
        val clean = who.replace(Regex("(?i)\\b(please|ko)\\b"), " ").replace(Regex("\\s+"), " ").trim()
        if (clean.isEmpty()) return null
        return clean.take(80)
    }

    private fun matchWebsite(raw: String): Command.OpenUrl? {
        val named = openPhrase(raw)?.removePrefix("website ")?.trim().orEmpty()
        if (!Regex("(?i)^[a-z0-9.-]+\\.[a-z]{2,}$").matches(named)) return null
        return Command.OpenUrl("https://$named", named)
    }

    private fun matchSite(raw: String): Command.OpenUrl? {
        val named = openPhrase(raw) ?: return null
        for ((pattern, target) in sites) {
            if (pattern.containsMatchIn(named) || pattern.containsMatchIn(raw)) {
                if (target.first.startsWith("whatsapp")) return null
                return Command.OpenUrl(target.first, target.second)
            }
        }
        if (Regex("(?i)whatsapp").containsMatchIn(named)) return null
        return null
    }

    private fun matchFact(raw: String): String? {
        val lead = Regex("(?i)^(?:what is|who is|what's|tell me about|details of|detail|batao|bata)\\s+(.+)$").find(raw)
        val tail = Regex("(?i)^(.+?)\\s+(?:kya hai|kya hota hai|ke bare mein|ke baare mein|ke bare me)$").find(raw)
        val query = (lead?.groupValues?.get(1) ?: tail?.groupValues?.get(1) ?: "").replace(Regex("[?.!]"), "").trim()
        if (query.isEmpty() || query.length > 160) return null
        return query
    }

    private fun openPhrase(raw: String): String? {
        val named = Regex("(?i)^(?:please\\s+)?(?:open|launch|start|kholo|khol)\\s+(.+)$").find(raw)
            ?: Regex("(?i)^(.+?)\\s+(?:kholo|khol do|open karo)$").find(raw)
            ?: Regex("^(?:کھولو|کھول)\\s+(.+)$").find(raw)
            ?: Regex("^(.+?)\\s+کھولو$").find(raw)
            ?: return null
        return named.groupValues[1].replace(Regex("(?i)\\b(app|ko|please|the)\\b"), " ").replace(Regex("\\s+"), " ").trim()
    }

    private fun matchOpen(raw: String): String? {
        val phrase = openPhrase(raw) ?: return null
        for ((pattern, name) in apps) {
            if (pattern.containsMatchIn(phrase) || pattern.containsMatchIn(raw)) return name
        }
        val cleaned = phrase.replace(Regex("[?.!]"), "").trim()
        if (cleaned.isEmpty() || cleaned.length > 80) return null
        if (Regex("(?i)^whatsapp$").matches(cleaned)) return "WhatsApp"
        return cleaned
    }

    private fun match(line: String, vararg patterns: String): String? {
        for (pattern in patterns) {
            val found = Regex(pattern).find(line) ?: continue
            val group = found.groupValues.getOrNull(1)?.trim().orEmpty()
            if (group.isNotEmpty()) return group
        }
        return null
    }
}
