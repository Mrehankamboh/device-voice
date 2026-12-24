package com.devicevoice.client

import java.time.LocalTime

/** Things a full-control assistant does on the phone itself. */
data class Alarm(val hour: Int, val minute: Int, val label: String?) : Command()
data class Timer(val seconds: Int, val label: String?) : Command()
data class Torch(val on: Boolean) : Command()
data class Media(val action: MediaAction) : Command()
data class VolumeLevel(val percent: Int) : Command()
data class Brightness(val percent: Int?, val up: Boolean) : Command()
data class Ringer(val mode: RingerMode) : Command()
data object Battery : Command()
data class Navigate(val place: String) : Command()
data class Camera(val selfie: Boolean) : Command()
data class Toggle(val setting: Setting, val on: Boolean?) : Command()
data class Sms(val who: String, val message: String) : Command()
data class SystemAction(val action: GlobalAction) : Command()
data class Tap(val label: String) : Command()
data class Type(val text: String) : Command()
data object Help : Command()

enum class MediaAction { PLAY, PAUSE, PREVIOUS }
enum class RingerMode { SILENT, VIBRATE, NORMAL, DND_ON, DND_OFF }
enum class Setting(val label: String) { WIFI("Wi-Fi"), BLUETOOTH("Bluetooth"), DATA("mobile data"), AIRPLANE("airplane mode"), LOCATION("location"), HOTSPOT("hotspot") }
enum class GlobalAction { HOME, BACK, RECENTS, NOTIFICATIONS, QUICK_SETTINGS, LOCK, SCREENSHOT, POWER, SCROLL_DOWN, SCROLL_UP }

/**
 * Reads device-control commands in English and Roman Urdu. Plain Kotlin, unit tested.
 * Returns null when [raw] is not one of them, so the older commands get their turn.
 */
object DeviceCommands {
    fun match(raw: String, now: LocalTime = LocalTime.now()): Command? {
        val line = raw.lowercase().replace(Regex("[?!]"), " ").replace(Regex("\\s+"), " ").trim().trimEnd('.')
        if (line.isEmpty()) return null
        return help(line) ?: reminder(raw, line, now) ?: alarm(line, now) ?: timer(line) ?: torch(line) ?: ringer(line) ?: battery(line) ?:
            toggle(line) ?: system(line) ?: media(line) ?: volume(line) ?: brightness(line) ?: navigate(raw, line) ?: camera(line) ?:
            sms(raw) ?: tap(raw, line) ?: type(raw, line)
    }

    private fun help(line: String): Command? {
        if (Regex("^(?:what can you do|help|what do you do|tum kya kar sakti ho|kya kya kar sakti ho)$").matches(line)) return Help
        return null
    }

    // ---------- Alarms, timers and reminders ----------

    private fun alarm(line: String, now: LocalTime): Command? {
        val found = Regex("^(?:please\\s+)?(?:set|put|create|add|lagao)?\\s*(?:an?\\s+|the\\s+)?alarm\\s+(?:for\\s+|at\\s+|on\\s+)?(.+)$").find(line)
            ?: Regex("^(?:please\\s+)?wake me(?: up)?\\s+(?:at\\s+)?(.+)$").find(line)
            ?: Regex("^(.+?)\\s+(?:ka|ki|pe|par|per)?\\s*alarm(?:\\s+(?:lagao|laga do|set karo|set kar do|lagana))?$").find(line)
            ?: return null
        val (hour, minute) = Clock.time(found.groupValues[1], now) ?: return null
        return Alarm(hour, minute, null)
    }

    private fun timer(line: String): Command? {
        val found = Regex("^(?:please\\s+)?(?:set|start|put|lagao)?\\s*(?:an?\\s+|the\\s+)?timer\\s+(?:for\\s+|of\\s+)?(.+)$").find(line)
            ?: Regex("^(.+?)\\s+(?:ka\\s+|ki\\s+)?timer(?:\\s+(?:lagao|laga do|set karo|start karo|chalao))?$").find(line)
            ?: Regex("^(?:countdown|count down)\\s+(?:for\\s+)?(.+)$").find(line)
            ?: return null
        val seconds = Clock.duration(found.groupValues[1]) ?: return null
        return Timer(seconds, null)
    }

    /** "remind me to call mom at 5 pm" sets an alarm with a label; "remind me in 10 minutes to stretch" sets a timer. */
    private fun reminder(raw: String, line: String, now: LocalTime): Command? {
        if (!line.startsWith("remind me") && !line.startsWith("yaad dilana") && !line.startsWith("mujhe yaad dilana")) return null
        val rest = raw.trim().replace(Regex("(?i)^(?:please\\s+)?(?:mujhe\\s+)?(?:remind me|yaad dilana)\\s*"), "").trimEnd('.', '!', '?')
        Regex("(?i)^(?:in|after)\\s+(.+?)\\s+(?:to|that|about)\\s+(.+)$").find(rest)?.let { m ->
            Clock.duration(m.groupValues[1])?.let { return Timer(it, m.groupValues[2].trim()) }
        }
        Regex("(?i)^(?:to|that|about)?\\s*(.+?)\\s+in\\s+(.+)$").find(rest)?.let { m ->
            Clock.duration(m.groupValues[2])?.let { return Timer(it, m.groupValues[1].trim()) }
        }
        Regex("(?i)^(?:at|by)\\s+(.+?)\\s+(?:to|that|about)\\s+(.+)$").find(rest)?.let { m ->
            Clock.time(m.groupValues[1], now)?.let { (h, mi) -> return Alarm(h, mi, m.groupValues[2].trim()) }
        }
        Regex("(?i)^(?:to|that|about)?\\s*(.+?)\\s+(?:at|by)\\s+(.+)$").find(rest)?.let { m ->
            Clock.time(m.groupValues[2], now)?.let { (h, mi) -> return Alarm(h, mi, m.groupValues[1].trim()) }
        }
        return null
    }

    // ---------- Phone hardware and sound ----------

    private fun torch(line: String): Command? {
        val light = "(?:flash ?light|torch|flash|light)"
        Regex("^(?:please\\s+)?(?:turn|switch|put)\\s+(on|off)\\s+(?:the\\s+)?$light$").find(line)?.let { return Torch(it.groupValues[1] == "on") }
        Regex("^(?:please\\s+)?(?:turn|switch)\\s+(?:the\\s+)?$light\\s+(on|off)$").find(line)?.let { return Torch(it.groupValues[1] == "on") }
        Regex("^(?:flash ?light|torch)\\s+(on|off|jalao|chalao|on karo|off karo|band karo|bujhao|band)$").find(line)?.let {
            return Torch(it.groupValues[1] in setOf("on", "jalao", "chalao", "on karo"))
        }
        return null
    }

    private fun ringer(line: String): Command? {
        if (Regex("^(?:turn on |enable |start )?(?:do not disturb|dnd)(?: on| mode)?$").matches(line)) return Ringer(RingerMode.DND_ON)
        if (Regex("^(?:turn off |disable |stop )(?:do not disturb|dnd)$|^(?:do not disturb|dnd) off$").matches(line)) return Ringer(RingerMode.DND_OFF)
        if (Regex("^(?:put |set |turn )?(?:the )?(?:phone )?(?:on |to )?silent(?: mode)?(?: on)?$|^silent (?:karo|kar do)$|^phone silent (?:karo|kar do)$").matches(line)) return Ringer(RingerMode.SILENT)
        if (Regex("^(?:put |set |turn )?(?:the )?(?:phone )?(?:on |to )?vibrat(?:e|ion)(?: mode)?(?: on)?$").matches(line)) return Ringer(RingerMode.VIBRATE)
        if (Regex("^(?:turn off silent(?: mode)?|ringer on|normal mode|unsilent|sound on|ring mode)$").matches(line)) return Ringer(RingerMode.NORMAL)
        return null
    }

    private fun battery(line: String): Command? {
        if (Regex("\\bbattery\\b|\\bcharge (?:left|level)\\b|\\bcharging\\b").containsMatchIn(line) &&
            !Regex("\\b(?:saver|settings)\\b").containsMatchIn(line)
        ) return Battery
        return null
    }

    private fun toggle(line: String): Command? {
        val names = mapOf(
            Setting.WIFI to "wi ?fi|wi-fi|wireless",
            Setting.BLUETOOTH to "bluetooth|blue tooth",
            Setting.DATA to "mobile data|cellular data|data",
            Setting.AIRPLANE to "airplane mode|aeroplane mode|flight mode|airplane",
            Setting.LOCATION to "location|gps",
            Setting.HOTSPOT to "hotspot|hot spot"
        )
        for ((setting, words) in names) {
            val w = "(?:$words)"
            Regex("^(?:please\\s+)?(?:turn|switch)\\s+(on|off)\\s+(?:the\\s+|my\\s+)?$w$").find(line)?.let { return Toggle(setting, it.groupValues[1] == "on") }
            Regex("^(?:please\\s+)?(?:turn|switch)\\s+(?:the\\s+|my\\s+)?$w\\s+(on|off)$").find(line)?.let { return Toggle(setting, it.groupValues[1] == "on") }
            Regex("^(?:enable|start|connect)\\s+(?:the\\s+)?$w$").find(line)?.let { return Toggle(setting, true) }
            Regex("^(?:disable|stop|disconnect)\\s+(?:the\\s+)?$w$").find(line)?.let { return Toggle(setting, false) }
            Regex("^$w\\s+(on|off|on karo|off karo|band karo|chalao|band)$").find(line)?.let { return Toggle(setting, it.groupValues[1] in setOf("on", "on karo", "chalao")) }
            Regex("^(?:open\\s+)?$w\\s+settings$").find(line)?.let { return Toggle(setting, null) }
        }
        return null
    }

    // ---------- Screen and system ----------

    private fun system(line: String): Command? {
        val table = listOf(
            "^(?:go\\s+(?:to\\s+(?:the\\s+)?)?home(?:\\s+screen)?|home screen|home|ghar jao|home par jao)$" to GlobalAction.HOME,
            "^(?:go\\s+back|back|wapas|peeche jao|wapas jao)$" to GlobalAction.BACK,
            "^(?:show\\s+|open\\s+)?(?:the\\s+)?recent(?:s| apps)?$|^app switcher$" to GlobalAction.RECENTS,
            "^(?:show|open|pull down)\\s+(?:my\\s+|the\\s+)?notifications$|^notifications$" to GlobalAction.NOTIFICATIONS,
            "^(?:show|open)\\s+(?:the\\s+)?quick settings$|^quick settings$" to GlobalAction.QUICK_SETTINGS,
            "^(?:lock(?:\\s+the)?\\s+(?:phone|screen|device)|lock|phone lock karo|screen lock karo)$" to GlobalAction.LOCK,
            "^(?:take\\s+(?:a\\s+)?screenshot|screenshot(?:\\s+(?:lo|le lo|lelo))?|capture (?:the )?screen)$" to GlobalAction.SCREENSHOT,
            "^(?:show\\s+|open\\s+)?(?:the\\s+)?power (?:menu|options)$" to GlobalAction.POWER,
            "^(?:scroll|swipe)\\s+down$|^neeche (?:karo|scroll karo)$|^page down$" to GlobalAction.SCROLL_DOWN,
            "^(?:scroll|swipe)\\s+up$|^upar (?:karo|scroll karo)$|^page up$" to GlobalAction.SCROLL_UP
        )
        for ((pattern, action) in table) if (Regex(pattern).matches(line)) return SystemAction(action)
        return null
    }

    private fun media(line: String): Command? {
        if (Regex("^(?:pause|stop)(?:\\s+(?:the\\s+)?(?:music|song|video|playback|audio))?$|^(?:music|gaana|gana|song)\\s+(?:band karo|rok do|roko|band)$").matches(line)) return Media(MediaAction.PAUSE)
        if (Regex("^(?:resume|continue|unpause)(?:\\s+(?:the\\s+)?(?:music|song|video|playback))?$|^play$").matches(line)) return Media(MediaAction.PLAY)
        if (Regex("^(?:previous|last|pichla|pichhla)(?:\\s+(?:song|track|gaana|gana))?$|^go back a (?:song|track)$").matches(line)) return Media(MediaAction.PREVIOUS)
        return null
    }

    private fun volume(line: String): Command? {
        if (Regex("^(?:mute|mute (?:the )?(?:volume|sound|phone)|awaaz band karo|awaz band karo|volume band karo)$").matches(line)) return VolumeLevel(0)
        if (Regex("^(?:unmute|unmute (?:the )?(?:volume|sound))$").matches(line)) return VolumeLevel(50)
        if (Regex("^(?:full|max|maximum) volume$|^volume (?:to )?(?:full|max|maximum)$|^volume full karo$").matches(line)) return VolumeLevel(100)
        Regex("^(?:set\\s+)?(?:the\\s+)?volume\\s+(?:to\\s+|at\\s+)?(\\d{1,3})\\s*(?:%|percent)?$").find(line)?.let {
            return VolumeLevel(it.groupValues[1].toInt().coerceIn(0, 100))
        }
        return null
    }

    private fun brightness(line: String): Command? {
        if (!Regex("\\bbrightness\\b|\\bbright\\b|\\bdim\\b").containsMatchIn(line)) return null
        Regex("(\\d{1,3})\\s*(?:%|percent)?").find(line)?.let { return Brightness(it.groupValues[1].toInt().coerceIn(1, 100), true) }
        if (Regex("\\b(?:max|maximum|full)\\b").containsMatchIn(line)) return Brightness(100, true)
        if (Regex("\\b(?:min|minimum|lowest)\\b").containsMatchIn(line)) return Brightness(5, false)
        if (Regex("\\b(?:up|increase|raise|higher|more|brighter|zyada|barhao)\\b").containsMatchIn(line)) return Brightness(null, true)
        if (Regex("\\b(?:down|decrease|lower|less|dim|dimmer|kam)\\b").containsMatchIn(line)) return Brightness(null, false)
        return null
    }

    // ---------- Places, camera and messages ----------

    private fun navigate(raw: String, line: String): Command? {
        val found = Regex("(?i)^(?:please\\s+)?(?:navigate|directions|get directions|take me|drive|route|show (?:me )?the way)\\s+(?:to\\s+)(.+)$").find(raw.trim())
            ?: Regex("(?i)^(?:please\\s+)?navigate\\s+(.+)$").find(raw.trim())
            ?: Regex("(?i)^(.+?)\\s+(?:ka|ki)\\s+(?:rasta|raasta|direction)\\s+(?:batao|dikhao)$").find(raw.trim())
            ?: return null
        val place = found.groupValues[1].trim().trimEnd('.', '?', '!')
        if (place.isEmpty() || line.contains("whatsapp")) return null
        return Navigate(place.take(120))
    }

    private fun camera(line: String): Command? {
        if (Regex("^(?:take|click|capture)\\s+(?:a\\s+)?selfie$|^selfie(?:\\s+(?:lo|le lo|lelo|khencho))?$|^open (?:the )?front camera$").matches(line)) return Camera(true)
        if (Regex("^(?:take|click|capture)\\s+(?:a\\s+)?(?:photo|picture|pic|photograph)$|^(?:open|start)\\s+(?:the\\s+)?camera$|^camera(?:\\s+(?:kholo|chalao|open karo))?$|^(?:photo|tasveer)\\s+(?:lo|le lo|khencho)$").matches(line)) return Camera(false)
        return null
    }

    private fun sms(raw: String): Command? {
        if (Regex("(?i)whatsapp").containsMatchIn(raw)) return null
        val text = raw.trim().trimEnd('.')
        val found = Regex("(?i)^(?:please\\s+)?(?:send\\s+(?:a\\s+)?)?(?:text|sms|text message)\\s+(?:to\\s+)?(.+?)\\s+(?:saying|that says|that|:)\\s+(.+)$").find(text)
            ?: Regex("(?i)^(?:please\\s+)?(?:send\\s+(?:a\\s+)?)?message\\s+(?:to\\s+)?(.+?)\\s+(?:saying|that says)\\s+(.+)$").find(text)
            ?: Regex("(?i)^(.+?)\\s+ko\\s+(?:sms|text|message)\\s+(?:karo|bhejo|kar do)\\s+(?:ke|ki|keh)\\s+(.+)$").find(text)
            ?: return null
        val who = found.groupValues[1].trim()
        val message = found.groupValues[2].trim()
        if (who.isEmpty() || message.isEmpty() || who.length > 60) return null
        return Sms(who, message.take(400))
    }

    /** "tap Send", "click on Settings", "press the OK button", "Send pe click karo". */
    private fun tap(raw: String, line: String): Command? {
        val text = raw.trim().trimEnd('.', '!', '?')
        val found = Regex("(?i)^(?:please\\s+)?(?:tap|click|press|select|touch)\\s+(?:on\\s+)?(?:the\\s+)?(.+?)(?:\\s+button)?$").find(text)
            ?: Regex("(?i)^(.+?)\\s+(?:pe|par|per)\\s+(?:click|tap)\\s+(?:karo|kar do)$").find(text)
            ?: Regex("(?i)^(.+?)\\s+dabao$").find(text)
            ?: return null
        val label = found.groupValues[1].trim()
        if (label.isEmpty() || label.length > 60 || line.contains("whatsapp")) return null
        return Tap(label)
    }

    /** "type hello how are you" into the box that has focus. WhatsApp search typing stays with the older command. */
    private fun type(raw: String, line: String): Command? {
        if (line.contains("whatsapp") || line.contains("excel")) return null
        val found = Regex("(?i)^(?:please\\s+)?(?:type|enter|write)\\s+(.+)$").find(raw.trim()) ?: return null
        val text = found.groupValues[1].trim()
        if (text.isEmpty()) return null
        return Type(text.take(500))
    }
}

/** Spoken times and durations. */
object Clock {
    private val words = mapOf(
        "one" to 1, "two" to 2, "three" to 3, "four" to 4, "five" to 5, "six" to 6, "seven" to 7, "eight" to 8,
        "nine" to 9, "ten" to 10, "eleven" to 11, "twelve" to 12, "fifteen" to 15, "twenty" to 20, "thirty" to 30,
        "forty" to 40, "forty five" to 45, "fifty" to 50, "sixty" to 60, "a" to 1, "an" to 1,
        "ek" to 1, "do" to 2, "teen" to 3, "char" to 4, "chaar" to 4, "paanch" to 5, "panch" to 5, "chhe" to 6, "che" to 6,
        "saat" to 7, "aath" to 8, "nau" to 9, "das" to 10, "gyarah" to 11, "barah" to 12, "baara" to 12, "pandrah" to 15,
        "bees" to 20, "tees" to 30
    )

    private fun number(token: String): Int? = token.toIntOrNull() ?: words[token]

    /**
     * "7", "7 am", "7:30 pm", "19:00", "seven thirty pm", "subah 7 baje", "shaam 6 baje".
     * Without am or pm, the next time that hour comes round is used.
     */
    fun time(spoken: String, now: LocalTime): Pair<Int, Int>? {
        var s = spoken.lowercase()
            .replace(Regex("\\ba\\.\\s?m\\.?"), "am").replace(Regex("\\bp\\.\\s?m\\.?"), "pm")
            .replace(Regex("(\\d)(am|pm)\\b"), "$1 $2")
            .replace(Regex("[?!,]"), " ").replace("o'clock", " ").replace("oclock", " ")
            .replace(Regex("\\b(?:baje|bajay|bje)\\b"), " ").replace(Regex("\\s+"), " ").trim().trimEnd('.')
        var half: String? = null
        Regex("\\b(am|pm|in the morning|in the evening|at night|tonight|in the afternoon|subah|sobah|subha|shaam|sham|raat|dopahar|dopehar)\\b").find(s)?.let {
            half = when (it.value) {
                "am", "in the morning", "subah", "sobah", "subha" -> "am"
                "dopahar", "dopehar" -> "noon"
                else -> "pm"
            }
            s = s.replace(it.value, " ").replace(Regex("\\s+"), " ").trim()
        }
        s = s.removePrefix("at ").removePrefix("for ").trim()
        val hm = Regex("^(\\d{1,2})[:.](\\d{2})$").find(s)
        var hour: Int
        var minute = 0
        if (hm != null) {
            hour = hm.groupValues[1].toInt()
            minute = hm.groupValues[2].toInt()
        } else {
            val parts = s.split(' ').filter { it.isNotEmpty() }
            if (parts.isEmpty() || parts.size > 3) return null
            hour = number(parts[0]) ?: return null
            if (parts.size >= 2) {
                val rest = parts.drop(1).joinToString(" ")
                minute = number(rest) ?: parts.drop(1).sumOf { number(it) ?: return null }
            }
        }
        if (hour !in 0..23 || minute !in 0..59) return null
        when (half) {
            "am" -> if (hour == 12) hour = 0 else if (hour > 12) return null
            "pm" -> if (hour in 1..11) hour += 12
            "noon" -> if (hour in 1..6) hour += 12
            else -> if (hour in 1..12) {
                // No am or pm: pick the next time this hour comes round.
                val morning = if (hour == 12) 0 else hour
                val evening = if (hour == 12) 12 else hour + 12
                val m = LocalTime.of(morning, minute)
                hour = if (m.isAfter(now)) morning else if (LocalTime.of(evening, minute).isAfter(now)) evening else morning
            }
        }
        return hour to minute
    }

    /** "10 minutes", "1 hour 30 minutes", "half an hour", "90 seconds", "paanch minute". Seconds, or null. */
    fun duration(spoken: String): Int? {
        val s = spoken.lowercase().replace(Regex("[?!,.]"), " ").replace(" and ", " ").replace(Regex("\\s+"), " ").trim()
        if (Regex("^(?:half an hour|half hour|aadha ghanta|adha ghanta)$").matches(s)) return 1800
        if (Regex("^(?:a quarter of an hour|quarter of an hour|quarter hour)$").matches(s)) return 900
        var total = 0
        var found = false
        val unit = Regex("(\\d+|[a-z]+(?: five)?)\\s+(hours?|hrs?|ghante?|ghanta|minutes?|mins?|minat|seconds?|secs?|second)\\b")
        for (m in unit.findAll(s)) {
            val n = number(m.groupValues[1]) ?: return null
            val u = m.groupValues[2]
            total += when {
                u.startsWith("h") || u.startsWith("g") -> n * 3600
                u.startsWith("m") -> n * 60
                else -> n
            }
            found = true
        }
        if (!found || total <= 0 || total > 24 * 3600) return null
        return total
    }
}
