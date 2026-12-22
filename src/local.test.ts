import assert from "node:assert/strict";
import { test } from "node:test";
import { firstVideoId, readDuck, readWeather, videoIds, weatherUrl, youtubeWatchUrl } from "./lookup.js";
import { cleanHeard, confirmAnswer, localAction } from "./local.js";
import { contactsFromJson, findContact, matchContact, normalizePhone, whichOne } from "./reach.js";

const now = new Date("2026-12-12T15:05:00");

test("local assistant answers the time and opens an app by voice", () => {
  const time = localAction("time kya hai", now);
  assert.equal(time?.kind, "say");
  assert.match(time && time.kind === "say" ? time.text : "", /time is/i);
  const open = localAction("notepad kholo", now);
  assert.deepEqual(open, { kind: "tool", name: "open_app", args: { name: "Notepad" } });
  const chrome = localAction("open chrome", now);
  assert.deepEqual(chrome, { kind: "tool", name: "open_app", args: { name: "Google Chrome" } });
  assert.equal(localAction("hello", now), null);
  assert.equal(cleanHeard("not pad khulo"), "notepad kholo");
  assert.deepEqual(localAction("یوٹیوب کھولو", now), { kind: "tool", name: "open_url", args: { url: "https://www.youtube.com" } });
  assert.deepEqual(localAction("گانا چلاؤ", now), { kind: "play", query: "popular songs" });
  assert.deepEqual(localAction("اگلا گانا", now), { kind: "play", query: "__next__" });
  assert.deepEqual(localAction("علی کو کال کرو", now), { kind: "call", who: "علی" });
  assert.deepEqual(localAction("نوٹ پیڈ کھولو", now), { kind: "tool", name: "open_app", args: { name: "Notepad" } });
  assert.deepEqual(localAction("youtube kholo", now), { kind: "tool", name: "open_url", args: { url: "https://www.youtube.com" } });
  assert.deepEqual(localAction("song play", now), { kind: "play", query: "popular songs" });
  assert.deepEqual(localAction("next song", now), { kind: "play", query: "__next__" });
  assert.deepEqual(localAction("change song to atif aslam", now), { kind: "play", query: "atif aslam" });
  assert.deepEqual(localAction("Ali ko call karo", now), { kind: "call", who: "Ali" });
  assert.deepEqual(localAction("call 0300 1234567", now), { kind: "call", who: "03001234567" });
  assert.deepEqual(localAction("Open the Shakib Alsan chat.", now), { kind: "chat", who: "Shakib Alsan" });
  assert.deepEqual(localAction("Open Shakib Alsan chat in WhatsApp.", now), { kind: "chat", who: "Shakib Alsan" });
  assert.deepEqual(localAction("WhatsApp K search bar Mein shakib alsala likho.", now), { kind: "chat", who: "shakib alsala" });
  assert.deepEqual(localAction("write shakaib arsalan of whatsapp search bar", now), { kind: "chat", who: "shakaib arsalan" });
  assert.deepEqual(localAction("Open Shakib Arsalan in WhatsApp", now), { kind: "chat", who: "Shakib Arsalan" });
  assert.deepEqual(localAction("Shakib ki chat kholo", now), { kind: "chat", who: "Shakib" });
  assert.equal(localAction("open whatsapp", now)?.kind, "tool");
  assert.deepEqual(localAction("Ali ko whatsapp par hello bhejo", now), { kind: "whatsapp", who: "Ali", message: "hello" });
  assert.equal(normalizePhone("0300-1234567"), "923001234567");
  assert.deepEqual(findContact("Ali", contactsFromJson('[{"name":"Ali","phone":"03001234567"}]')), { name: "Ali", phone: "923001234567" });
  assert.equal(findContact("Nobody", []), null);
  assert.deepEqual(videoIds('{"videoId":"e5LShHAE03A"}{"videoId":"abcdefghijk"}'), ["e5LShHAE03A", "abcdefghijk"]);
  assert.deepEqual(localAction("play atif aslam", now), { kind: "play", query: "atif aslam" });
  assert.deepEqual(localAction("play any song", now), { kind: "play", query: "popular songs" });
  assert.deepEqual(localAction("Now play any song.", now), { kind: "play", query: "popular songs" });
  assert.deepEqual(localAction("play song on youtube", now), { kind: "play", query: "popular songs" });
  assert.deepEqual(localAction("को खोला और यानी कोई भी सॉन्ग।", now), { kind: "play", query: "popular songs" });
  assert.deepEqual(localAction("https://www.youtube.com/watch?v=JcVLsdK6Zvs&autoplay=1", now), { kind: "play", query: "__id__JcVLsdK6Zvs" });
  assert.equal(cleanHeard("\u092F\u0942\u091F\u0940\u092E?"), "youtube kholo");
  assert.equal(localAction("weather kya hai", now)?.kind, "weather");
  assert.deepEqual(localAction("photosynthesis kya hai", now), { kind: "fact", query: "photosynthesis" });
  assert.equal(readWeather("Lahore: Clear, +17°C"), "The weather is Lahore: Clear, +17°C.");
  assert.equal(firstVideoId('{"videoId":"e5LShHAE03A"}'), "e5LShHAE03A");
  assert.equal(youtubeWatchUrl("e5LShHAE03A"), "https://www.youtube.com/watch?v=e5LShHAE03A&autoplay=1");
  assert.match(readDuck('{"AbstractText":"Photosynthesis is a process."}') ?? "", /Photosynthesis/);
});

test("messages, songs, and words containing time/date/weather are not hijacked", () => {
  assert.deepEqual(localAction("Ali ko whatsapp par main time pe aaunga", now), { kind: "whatsapp", who: "Ali", message: "main time pe aaunga" });
  assert.deepEqual(localAction("message Ali on whatsapp the weather is nice", now), { kind: "whatsapp", who: "Ali", message: "the weather is nice" });
  assert.deepEqual(localAction("play time after time", now), { kind: "play", query: "time after time" });
  assert.deepEqual(localAction("what is the date palm", now), { kind: "fact", query: "the date palm" });
  assert.equal(localAction("the meeting time changed", now)?.kind === "say", false);
  assert.equal(localAction("is the weather app broken", now)?.kind === "weather", false);
});

test("time, date, and weather answer whole questions", () => {
  for (const line of ["what time is it", "What's the time?", "what is the time", "time kya hai", "kitne baje hain", "abhi kitne baje hain", "time", "time batao", "waqt kya hai", "وقت کیا ہے", "کتنے بجے ہیں"]) {
    const action = localAction(line, now);
    assert.equal(action?.kind, "say", line);
    assert.match(action && action.kind === "say" ? action.text : "", /time is/i, line);
  }
  for (const line of ["aaj ki date", "what is the date", "what's the date today", "today's date", "date kya hai", "aaj kya date hai", "aaj ki tareekh", "آج کی تاریخ"]) {
    const action = localAction(line, now);
    assert.match(action && action.kind === "say" ? action.text : "", /Today is/, line);
  }
  for (const line of ["weather", "weather kya hai", "mausam", "mausam kaisa hai", "aaj ka mausam", "what's the weather", "how is the weather today", "موسم کیسا ہے"]) {
    assert.deepEqual(localAction(line, now), { kind: "weather" }, line);
  }
  assert.deepEqual(localAction("weather in Lahore", now), { kind: "weather", place: "Lahore" });
  assert.deepEqual(localAction("what is the weather in Karachi", now), { kind: "weather", place: "Karachi" });
  assert.deepEqual(localAction("Lahore ka mausam", now), { kind: "weather", place: "Lahore" });
  assert.equal(weatherUrl("New York"), "https://wttr.in/New%20York?format=%l:+%C,+%t");
  assert.equal(weatherUrl(), "https://wttr.in/?format=%l:+%C,+%t");
});

test("a number dials only after an explicit call verb", () => {
  assert.equal(localAction("phone number 0300 1234567 save karo", now)?.kind === "call", false);
  assert.equal(localAction("my phone is 03001234567", now)?.kind === "call", false);
  assert.equal(localAction("the call was at 03001234567", now)?.kind === "call", false);
  assert.deepEqual(localAction("call 0300 1234567", now), { kind: "call", who: "03001234567" });
  assert.deepEqual(localAction("dial 0300-1234567", now), { kind: "call", who: "03001234567" });
  assert.deepEqual(localAction("03001234567 ko call karo", now), { kind: "call", who: "03001234567" });
  assert.deepEqual(localAction("Ali ko phone karo", now), { kind: "call", who: "Ali" });
  assert.deepEqual(localAction("Ali ko phone lagao", now), { kind: "call", who: "Ali" });
  assert.deepEqual(localAction("call Ali.", now), { kind: "call", who: "Ali" });
});

test("phone numbers normalise to international digits", () => {
  assert.equal(normalizePhone("0092 300 1234567"), "923001234567");
  assert.equal(normalizePhone("+92 300 1234567"), "923001234567");
  assert.equal(normalizePhone("03001234567"), "923001234567");
  assert.equal(normalizePhone("3001234567"), "923001234567");
  assert.equal(normalizePhone("923001234567"), "923001234567");
  assert.equal(normalizePhone("+1 650 555 1234"), "16505551234");
  assert.equal(normalizePhone("0044 20 7946 0958"), "442079460958");
  assert.equal(normalizePhone("1234567"), null);
  assert.equal(normalizePhone("0300123456"), null);
  assert.equal(normalizePhone("+0300 1234567"), null);
  assert.equal(normalizePhone("1234567890123456"), null);
  assert.equal(normalizePhone("03001234567", "44"), "443001234567");
});

test("contacts match by full name or whole word, never by substring", () => {
  const book = contactsFromJson(
    JSON.stringify([
      { name: "Ahmed", phone: "03001111111" },
      { name: "Alina", phone: "03002222222" },
      { name: "Ali Khan", phone: "03003333333" },
      { name: "Ali Raza", phone: "03004444444" },
      { name: "Sara Malik", phone: "03005555555" },
    ]),
  );
  assert.deepEqual(matchContact("me", book), { kind: "none" });
  assert.deepEqual(matchContact("al", book), { kind: "none" });
  assert.deepEqual(matchContact("him", book), { kind: "none" });
  assert.deepEqual(matchContact("mom", book), { kind: "none" });
  assert.deepEqual(matchContact("alin", book), { kind: "none" });
  assert.deepEqual(matchContact("Alina", book), { kind: "exact", name: "Alina", phone: "923002222222" });
  assert.deepEqual(matchContact("ali khan", book), { kind: "exact", name: "Ali Khan", phone: "923003333333" });
  assert.deepEqual(matchContact("Sara", book), { kind: "word", name: "Sara Malik", phone: "923005555555" });
  assert.deepEqual(matchContact("Ali", book), { kind: "ambiguous", names: ["Ali Khan", "Ali Raza"] });
  assert.equal(whichOne(["Ali Khan", "Ali Raza"]), "Which one: Ali Khan or Ali Raza? Say the full name.");
  assert.deepEqual(matchContact("0300 1234567", book), { kind: "number", name: "923001234567", phone: "923001234567" });
  assert.deepEqual(matchContact("number 0300 1234567 save karo", book), { kind: "none" });
  assert.equal(findContact("Ali", book), null);
  const mom = contactsFromJson('[{"name":"Mom","phone":"03006666666"}]');
  assert.deepEqual(matchContact("mom", mom), { kind: "exact", name: "Mom", phone: "923006666666" });
});

test("yes and no answers for a waiting action", () => {
  for (const line of ["yes", "Yes.", "haan", "ji haan", "send it", "ہاں", "ok"]) assert.equal(confirmAnswer(line), "yes", line);
  for (const line of ["no", "cancel", "nahi", "nahin", "rehne do", "نہیں"]) assert.equal(confirmAnswer(line), "no", line);
  for (const line of ["yes call Ali", "open notepad", "what time is it"]) assert.equal(confirmAnswer(line), null, line);
});
