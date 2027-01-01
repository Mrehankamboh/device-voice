package com.devicevoice.client

object Heard {
    private val cons = mapOf(
        "क" to "ک", "ख" to "کھ", "ग" to "گ", "घ" to "گھ", "ङ" to "ن",
        "च" to "چ", "छ" to "چھ", "ज" to "ج", "झ" to "جھ", "ञ" to "ن",
        "ट" to "ٹ", "ठ" to "ٹھ", "ड" to "ڈ", "ढ" to "ڈھ", "ण" to "ن",
        "त" to "ت", "थ" to "تھ", "द" to "د", "ध" to "دھ", "न" to "ن",
        "प" to "پ", "फ" to "ف", "ब" to "ب", "भ" to "بھ", "म" to "م",
        "य" to "ی", "र" to "ر", "ल" to "ل", "व" to "و",
        "श" to "ش", "ष" to "ش", "स" to "س", "ह" to "ہ",
        "क़" to "ق", "ख़" to "خ", "ग़" to "غ", "ज़" to "ز", "फ़" to "ف", "ड़" to "ڑ", "ढ़" to "ڑھ"
    )
    private val indep = mapOf(
        "अ" to "ا", "आ" to "آ", "इ" to "ا", "ई" to "ای", "उ" to "ا", "ऊ" to "او",
        "ए" to "اے", "ऐ" to "اے", "ओ" to "او", "औ" to "او", "ऋ" to "ر"
    )
    private val matra = mapOf(
        "ा" to "ا", "ि" to "", "ी" to "ی", "ु" to "", "ू" to "و", "े" to "ے", "ै" to "ے",
        "ो" to "و", "ौ" to "و", "ॉ" to "ا", "ृ" to ""
    )

    fun clean(text: String): String {
        return devanagariToUrdu(text)
            .let { line -> Hearing.afterWake(line)?.takeIf { it.isNotEmpty() } ?: line }
            .replace(Regex("یوٹیوب\\s*کھول\\S*|يونيوب"), "youtube kholo")
            .replace(Regex("^(?:یوٹیم|یوٹیوب|youtube)[?؟.!]*$", RegexOption.IGNORE_CASE), "youtube kholo")
            .replace(Regex("اگلا\\s*گانا|اگلی\\s*گانا|گانا\\s*بدل\\S*"), "next song")
            .replace(Regex("گانا\\s*چلا\\S*|گانا\\s*بجا\\S*"), "song play")
            .replace(Regex("کوئ?ی\\s*بھی\\s*(?:گانا|سانگ|سنگ)"), "song play")
            .replace(Regex("نوٹ\\s*پیڈ\\s*کھول\\S*"), "notepad kholo")
            .replace(Regex("کروم\\s*کھول\\S*"), "chrome kholo")
            .replace(Regex("سیٹنگ\\S*\\s*کھول\\S*"), "settings kholo")
            .replace(Regex("گوگل\\s*کھول\\S*"), "google kholo")
            .replace(Regex("واٹس\\s*ایپ\\s*کھول\\S*"), "whatsapp kholo")
            .replace(Regex("کو\\s*کال\\s*کرو"), " ko call karo")
            .replace(Regex("کو\\s*واٹس\\s*ایپ\\s*(?:پر|پے)\\s*"), " ko whatsapp par ")
            .replace(Regex("آواز\\s*بڑھا\\S*|والیوم\\s*بڑھا\\S*"), "volume up")
            .replace(Regex("آواز\\s*کم\\S*|والیوم\\s*کم\\S*"), "volume down")
            .replace(Regex("وقت\\s*کیا\\S*|ٹائم"), "time")
            .replace(Regex("موسم\\s*بتا\\S*"), "weather")
            .replace(Regex("\\b(note[\\s-]*pad|not[\\s-]*pad|node[\\s-]*pad)\\b", RegexOption.IGNORE_CASE), "notepad")
            .replace(Regex("\\b(khulo|kolo|colo|khola)\\b", RegexOption.IGNORE_CASE), "kholo")
            .replace(Regex("\\b(crome|krome|krom)\\b", RegexOption.IGNORE_CASE), "chrome")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    /** Hindi letters become Urdu letters, so both are matched by the same patterns. Other text is unchanged. */
    fun script(text: String): String = devanagariToUrdu(text)

    // Letters with a dot under them (nukta) are the Urdu sounds: क़ is ق, not ک. Recognizers write them
    // either as one character or as the letter followed by the dot.
    private val dotted = mapOf(
        "\u0958" to "ق", "\u0959" to "خ", "\u095A" to "غ", "\u095B" to "ز", "\u095C" to "ڑ", "\u095D" to "ڑھ", "\u095E" to "ف",
        "क\u093C" to "ق", "ख\u093C" to "خ", "ग\u093C" to "غ", "ज\u093C" to "ز", "ड\u093C" to "ڑ", "ढ\u093C" to "ڑھ", "फ\u093C" to "ف"
    )

    private fun devanagariToUrdu(text: String): String {
        if (!Regex("[\\u0900-\\u097F]").containsMatchIn(text)) return text
        var source = text
        dotted.forEach { (hindi, urdu) -> source = source.replace(hindi, urdu) }
        val out = StringBuilder()
        for (ch in source) {
            val s = ch.toString()
            if (s == "्" || s == "़") continue
            if (s == "ं" || s == "ँ") {
                out.append("ن")
                continue
            }
            if (s == "ई" && out.endsWith("و")) {
                out.append("ی")
                continue
            }
            if (matra.containsKey(s)) {
                out.append(matra[s])
                continue
            }
            if (indep.containsKey(s)) {
                // Inside a word "आ" is a plain alif: "हुआ" is ہا, not ہآ.
                val midWord = out.isNotEmpty() && !out.last().isWhitespace()
                out.append(if (midWord && s == "आ") "ا" else indep[s])
                continue
            }
            if (cons.containsKey(s)) {
                out.append(cons[s])
                continue
            }
            out.append(ch)
        }
        return out.toString()
    }
}
