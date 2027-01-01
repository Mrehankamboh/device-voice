// Hindi script (Devanagari) written the way people in Pakistan type Urdu: "वक़्त क्या हुआ है" -> "waqt kya hua hai".
//
// Spoken Urdu and Hindi sound the same. The speech model writes them down far more exactly in Hindi
// script than in Urdu script, and Voice's commands are matched in Roman Urdu and English, so speech in
// either language is heard as Hindi and then spelled out here.

const CONSONANTS = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "व": "w", "श": "sh",
  "ष": "sh", "स": "s", "ह": "h", "ळ": "l",
};
// A dot under a letter (nukta) gives the Urdu sounds.
const DOTTED = { "क": "q", "ख": "kh", "ग": "gh", "ज": "z", "ड": "r", "ढ": "rh", "फ": "f", "य": "y" };
const PRECOMPOSED = { "\u0958": "क", "\u0959": "ख", "\u095a": "ग", "\u095b": "ज", "\u095c": "ड", "\u095d": "ढ", "\u095e": "फ", "\u095f": "य" };
const VOWELS = { "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o", "ऍ": "e" };
const SIGNS = { "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e" };
const NUKTA = "\u093c";
const SHORT = { aa: "a", ee: "i", oo: "u" };
const VIRAMA = "\u094d";

// Words whose usual spelling the letter rules would not give, and English and place names the
// speech model writes in Hindi script.
const WORDS = {
  "है": "hai", "हैं": "hain", "में": "mein", "मैं": "main", "नहीं": "nahi", "हाँ": "haan", "हां": "haan", "और": "aur",
  "क्या": "kya", "वक्त": "waqt", "आज": "aaj", "कल": "kal", "का": "ka", "की": "ki", "के": "ke", "को": "ko", "से": "se",
  "पर": "par", "ये": "ye", "यह": "ye", "वो": "wo", "वह": "wo", "हो": "ho", "था": "tha", "थी": "thi", "भी": "bhi",
  "ही": "hi", "तो": "to", "मुझे": "mujhe", "आप": "aap", "तुम": "tum", "कब": "kab", "कहाँ": "kahan", "कहां": "kahan",
  "कैसे": "kaise", "कैसा": "kaisa", "कैसी": "kaisi", "कितने": "kitne", "कितना": "kitna", "कितनी": "kitni", "बजे": "baje",
  "बज": "baj", "गए": "gaye", "गये": "gaye", "गया": "gaya", "हुआ": "hua", "हुई": "hui", "ठीक": "theek", "मौसम": "mausam",
  "तारीख": "tareekh", "दिन": "din", "खोलो": "kholo", "चलाओ": "chalao", "लगाओ": "lagao", "करो": "karo", "बताओ": "batao",
  "भेजो": "bhejo", "हूँ": "hoon", "हूं": "hoon", "अभी": "abhi", "बहुत": "bahut", "बात": "baat", "नाम": "naam",
  "हे": "hey", "हाय": "hi", "नोवा": "nova", "टाइम": "time", "डेट": "date", "वेदर": "weather", "यूट्यूब": "youtube",
  "व्हाट्सएप": "whatsapp", "व्हाट्सऐप": "whatsapp", "वॉट्सऐप": "whatsapp", "वाट्सएप": "whatsapp", "गूगल": "google",
  "फेसबुक": "facebook", "इंस्टाग्राम": "instagram", "नोटपैड": "notepad", "कैलकुलेटर": "calculator", "क्रोम": "chrome",
  "सेटिंग्स": "settings", "सेटिंग": "settings", "कॉल": "call", "मैसेज": "message", "ओपन": "open", "प्ले": "play",
  "गाना": "gaana", "सॉन्ग": "song", "म्यूजिक": "music", "रिमाइंडर": "reminder", "नोट": "note", "न्यूज": "news",
  "लाहौर": "lahore", "कराची": "karachi", "इस्लामाबाद": "islamabad", "रावलपिंडी": "rawalpindi", "फैसलाबाद": "faisalabad",
  "मुल्तान": "multan", "पेशावर": "peshawar", "क्वेटा": "quetta", "सियालकोट": "sialkot", "दिल्ली": "delhi",
};

const WORD = /[\u0900-\u0963\u0966-\u097f\u200c\u200d]+/g;

/** The word with dots and joiners taken out, for looking it up in WORDS. */
function plain(word) {
  return [...word].map((ch) => PRECOMPOSED[ch] || ch).join("").replace(/[\u093c\u200c\u200d]/g, "");
}

function spell(word) {
  const known = WORDS[word] || WORDS[plain(word)];
  if (known) return known;
  // c: a consonant, with "schwa" while it still carries its unwritten "a"; v: a vowel; n: a nasal mark.
  const tokens = [];
  for (const raw of word) {
    const ch = PRECOMPOSED[raw] ? null : raw;
    if (PRECOMPOSED[raw]) {
      tokens.push({ kind: "c", sound: DOTTED[PRECOMPOSED[raw]], schwa: true });
    } else if (CONSONANTS[ch]) {
      tokens.push({ kind: "c", sound: CONSONANTS[ch], letter: ch, schwa: true });
    } else if (ch === NUKTA) {
      const last = tokens[tokens.length - 1];
      if (last && last.kind === "c" && DOTTED[last.letter]) last.sound = DOTTED[last.letter];
    } else if (SIGNS[ch] || ch === VIRAMA) {
      const last = tokens[tokens.length - 1];
      if (last && last.kind === "c") last.schwa = false;
      if (SIGNS[ch]) tokens.push({ kind: "v", sound: SIGNS[ch] });
    } else if (VOWELS[ch]) {
      const last = tokens[tokens.length - 1];
      // After another vowel a long vowel is written short: "हुआ" is "hua", not "huaa".
      const after = last && (last.kind === "v" || (last.kind === "c" && last.schwa));
      tokens.push({ kind: "v", sound: after ? SHORT[VOWELS[ch]] || VOWELS[ch] : VOWELS[ch] });
    } else if (ch === "ं" || ch === "ँ") {
      tokens.push({ kind: "n", sound: "n" });
    } else if (ch === "ः") {
      tokens.push({ kind: "n", sound: "h" });
    } else if (ch >= "०" && ch <= "९") {
      tokens.push({ kind: "v", sound: String(ch.charCodeAt(0) - 0x966) });
    }
  }
  const consonants = tokens.filter((token) => token.kind === "c");
  // The last consonant of a word is said without its "a": "मौसम" is "mausam", not "mausama".
  const lastConsonant = consonants[consonants.length - 1];
  if (lastConsonant && tokens[tokens.length - 1] === lastConsonant && tokens.length > 1) lastConsonant.schwa = false;
  // Inside a word, the "a" after a vowel is dropped when the next consonant carries a vowel:
  // "कितने" is "kitne" and "करना" is "karna", but "करो" stays "karo".
  for (let index = 1; index < tokens.length - 1; index += 1) {
    const token = tokens[index];
    if (token.kind !== "c" || !token.schwa) continue;
    const before = tokens[index - 1];
    const next = tokens[index + 1];
    const voicedBefore = before.kind === "v" || (before.kind === "c" && before.schwa);
    const nextHasVowel = next.kind === "c" && (next.schwa || tokens[index + 2]?.kind === "v");
    if (voicedBefore && nextHasVowel) token.schwa = false;
  }
  let out = "";
  tokens.forEach((token, index) => {
    let sound = token.sound;
    if (token.kind === "v") {
      // Long vowels are written double only before a last consonant ("बात" baat, "ठीक" theek),
      // and single elsewhere ("कैसा" kaisa, "बताओ" batao, "की" ki).
      const next = tokens[index + 1];
      const closes = next && next.kind !== "v" && index + 2 >= tokens.length;
      if (!closes && SHORT[sound] && index > 0) sound = SHORT[sound];
    }
    out += sound;
    if (token.kind === "c" && token.schwa) out += "a";
  });
  return out;
}

/** Text with every word in Hindi script spelled out in Latin letters. Other text is left as it is. */
function romanize(text) {
  return String(text || "").replace(WORD, (word) => spell(word)).replace(/[।॥]/g, ".");
}

module.exports = { romanize };
