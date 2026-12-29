package com.devicevoice.client

/**
 * Turns what the speech recognizer heard into what Voice acts on. Plain Kotlin with no Android
 * calls, so it runs in unit tests.
 *
 * The recognizer gives several guesses for one utterance, best first. Voice looks at all of them:
 * the wake phrase may only be in the second guess, and the second guess may be the one that makes
 * sense as a command ("call Ali" instead of "call alley").
 */
object Hearing {
    /** Words the recognizer writes for "hey". */
    private const val GREET = "(?:hey|hay|hei|heyy|hi|hii|he|ay|aye|a|ok|okay|hello)"

    /** Words the recognizer writes for "Nova". "Noah" is the most common miss. */
    private const val NAME = "(?:nova|novah|novaa|nava|nowa|noa|noah|nouva|knova|innova|inova|nover|no va)"

    private val latinWake = Regex(
        "^\\s*(?:(?:um+|uh+|so|oh|and)[,\\s]+)?$GREET[\\s,.!-]*$NAME\\b[\\s,.!?:-]*(.*)$",
        RegexOption.IGNORE_CASE
    )
    /**
     * Hey Nova after up to three other words, when the session began mid-sentence or the speaker
     * started with "okay so". Only a clear greeting counts here, never "a nova".
     */
    private val laterWake = Regex(
        "^(?:\\s*[^\\s]+){1,3}?[\\s,.!]+(?:hey|hay|hei|heyy|hi|ok|okay|hello)[\\s,.!-]*$NAME\\b[\\s,.!?:-]*(.*)$",
        RegexOption.IGNORE_CASE
    )
    private val joinedWake = Regex("^\\s*(?:heynova|hinova|heynoah)\\b[\\s,.!?:-]*(.*)$", RegexOption.IGNORE_CASE)

    /** Urdu letters. Hindi (Devanagari) is turned into Urdu letters before this is tried. */
    private val urduWake = Regex("^\\s*(?:ہے|ہیے|ہئے|ہائے|ہائی|ہیلو|ہی|اے)\\s*(?:نووا|نوا|نووہ|نوہ|نووآ)[\\s،,.!؟?:-]*(.*)$")

    /**
     * What follows the wake phrase in one guess, with the speaker's own casing, digits and
     * punctuation kept. "" when only the wake phrase was said, null when it does not start the guess.
     */
    fun afterWake(raw: String): String? {
        val text = Heard.script(raw)
        val found = latinWake.find(text) ?: joinedWake.find(text) ?: urduWake.find(text) ?: laterWake.find(text) ?: return null
        return found.groupValues[1].trim().trim(',', '.', '،', '-').trim()
    }

    /**
     * The command to run from the guesses for one utterance that may start with the wake phrase.
     * Null when no guess starts with it, "" when the wake phrase was said alone.
     */
    fun wakeCommand(guesses: List<String>): String? {
        val rests = guesses.mapNotNull { afterWake(it) }
        if (rests.isEmpty()) return null
        val said = rests.filter { it.isNotEmpty() }
        if (said.isEmpty()) return ""
        return pick(said)
    }

    /** The guess Voice understands: the first that is a real command, otherwise the recognizer's best guess. */
    fun pick(guesses: List<String>): String {
        val heard = guesses.map { it.trim() }.filter { it.isNotEmpty() }
        if (heard.isEmpty()) return ""
        return heard.firstOrNull { Commands.understands(it) } ?: heard.first()
    }
}

/** Matches a spoken name against contact names, allowing for the small spelling misses speech recognizers make. */
object Names {
    fun normalize(raw: String): String {
        return raw.lowercase().replace(Regex("[^\\p{L}\\p{N} ]"), " ").replace(Regex("\\s+"), " ").trim()
    }

    /**
     * 100 exact name, 80 the spoken words begin the name (first name), 60 every spoken word is a
     * whole word of it, 40 every spoken word is one letter off a word of it (Ahmed for Ahmad,
     * Osman for Usman), else 0. A piece of another name ("Ali" inside "Salim") never counts.
     */
    fun score(got: String, want: String): Int {
        if (got.isEmpty() || want.isEmpty()) return 0
        if (got == want) return 100
        val gotWords = got.split(' ')
        val wantWords = want.split(' ')
        if (wantWords.size <= gotWords.size && gotWords.subList(0, wantWords.size) == wantWords) return 80
        if (wantWords.all { it in gotWords }) return 60
        if (wantWords.all { spoken -> gotWords.any { close(it, spoken) } }) return 40
        return 0
    }

    /** One letter changed, added or removed, and only for words of four letters or more. */
    private fun close(a: String, b: String): Boolean {
        if (a == b) return true
        if (a.length < 4 || b.length < 4 || kotlin.math.abs(a.length - b.length) > 1) return false
        var i = 0
        var j = 0
        var edits = 0
        while (i < a.length && j < b.length) {
            if (a[i] == b[j]) {
                i++
                j++
                continue
            }
            edits++
            if (edits > 1) return false
            when {
                a.length > b.length -> i++
                a.length < b.length -> j++
                else -> {
                    i++
                    j++
                }
            }
        }
        edits += (a.length - i) + (b.length - j)
        return edits <= 1
    }
}
