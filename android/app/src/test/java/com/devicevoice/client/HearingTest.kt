package com.devicevoice.client

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HearingTest {
    @Test
    fun wakePhraseIsFoundTheWaysRecognizersWriteIt() {
        for (heard in listOf("hey nova", "Hey Nova", "Hey, Nova.", "hi nova", "hey noah", "Hey Nava", "a nova", "ok nova", "heynova", "um hey nova")) {
            assertEquals(heard, "", Hearing.afterWake(heard))
        }
    }

    @Test
    fun wakePhraseInUrduAndHindiLetters() {
        assertEquals("", Hearing.afterWake("ہے نووا"))
        assertEquals("", Hearing.afterWake("हे नोवा"))
        assertEquals("ٹائم کیا ہے", Hearing.afterWake("ہائے نووا ٹائم کیا ہے"))
    }

    @Test
    fun wakePhraseAfterAFewOtherWords() {
        assertEquals("open youtube", Hearing.afterWake("okay so hey nova open youtube"))
        assertEquals("", Hearing.afterWake("um okay hey Nova"))
        assertEquals("what time is it", Hearing.afterWake("hey no va what time is it"))
        // Too far into a sentence, or no clear greeting: not for Nova.
        assertNull(Hearing.afterWake("I told my friend about it and then hey nova"))
        assertNull(Hearing.afterWake("this is a nova"))
    }

    @Test
    fun otherSpeechIsNotTheWakePhrase() {
        for (heard in listOf("", "hello there", "nova", "call nova", "hey novak", "renovation", "what is a supernova")) {
            assertNull(heard, Hearing.afterWake(heard))
        }
    }

    @Test
    fun commandAfterTheWakePhraseKeepsDigitsAndApostrophes() {
        assertEquals("call 0300 1234567", Hearing.afterWake("Hey Nova call 0300 1234567"))
        assertEquals("what's the weather", Hearing.afterWake("hey nova, what's the weather"))
        assertEquals("Ali ko call karo", Hearing.afterWake("Hey Nova Ali ko call karo"))
    }

    @Test
    fun wakeCommandLooksAtEveryGuess() {
        // The wake phrase is only in the second guess.
        assertEquals("open youtube", Hearing.wakeCommand(listOf("hey over open youtube", "hey nova open youtube")))
        // The wake phrase alone.
        assertEquals("", Hearing.wakeCommand(listOf("hey nova", "hey over")))
        assertNull(Hearing.wakeCommand(listOf("good morning", "good mourning")))
    }

    @Test
    fun pickPrefersTheGuessThatIsACommand() {
        assertEquals("play believer on youtube", Hearing.pick(listOf("blame believer on you too", "play believer on youtube")))
        assertEquals("open WhatsApp", Hearing.pick(listOf("open WhatsApp", "open what's up")))
        // Nothing is a command: keep the recognizer's best guess.
        assertEquals("blue sky thinking", Hearing.pick(listOf("blue sky thinking", "blue skies thinking")))
        assertEquals("", Hearing.pick(listOf("", "  ")))
    }

    @Test
    fun commandsUnderstandEnglishAndRomanUrdu() {
        assertTrue(Commands.understands("what time is it"))
        assertTrue(Commands.understands("volume up"))
        assertTrue(Commands.understands("Ali ko call karo"))
        assertTrue(Commands.understands("gaana chalao"))
        assertFalse(Commands.understands("blue sky thinking"))
        assertEquals(Command.Call("Ali"), Commands.parse("Hey Nova Ali ko call karo"))
        assertEquals(Command.Call("03001234567"), Commands.parse("hey nova call 0300 1234567"))
        assertEquals(Command.Weather(""), Commands.parse("hi nova what's the weather"))
    }

    @Test
    fun contactNamesAllowSmallSpellingMisses() {
        assertEquals(100, Names.score("ali khan", "ali khan"))
        assertEquals(80, Names.score("ali khan", "ali"))
        assertEquals(60, Names.score("ali khan", "khan"))
        assertEquals(40, Names.score("ahmad raza", "ahmed"))
        assertEquals(40, Names.score("usman", "osman"))
        // Short names must match exactly, and a piece of another name never counts.
        assertEquals(0, Names.score("ali", "ala"))
        assertEquals(0, Names.score("salim", "ali"))
        assertEquals(0, Names.score("natalia", "ali"))
    }

    @Test
    fun weatherAsksAboutTheCitySaid() {
        assertEquals(Command.Weather("lahore"), Commands.parse("hey nova tell me about weather of Lahore"))
        assertEquals(Command.Weather("karachi"), Commands.parse("what's the weather like in Karachi today"))
        assertEquals(Command.Weather("rahim yar khan"), Commands.parse("how is the weather in Rahim Yar Khan"))
        assertEquals(Command.Weather("lahore"), Commands.parse("Lahore ka mausam kaisa hai"))
        assertEquals("lahore", Commands.weatherPlace("لاہور کا موسم"))
        assertEquals(Command.Weather(""), Commands.parse("weather"))
    }

    @Test
    fun urduAndHindiQuestionsAboutTheTimeAndDayAreAnswered() {
        assertEquals("وقت کیا ہا ہے", Heard.script("वक़्त क्या हुआ है"))
        assertEquals(Heard.script("वक़्त क्या हुआ है"), Heard.script("वक़्त क्या हुआ है"))
        for (heard in listOf("waqt kya hua hai", "kitne baj gaye", "kitne baje hain", Heard.script("वक़्त क्या हुआ है"), "کتنے بج گئے")) {
            assertTrue(heard, (Commands.parse(heard) as? Command.Say)?.text?.startsWith("The time is") == true)
        }
        for (heard in listOf("aaj kaun sa din hai", "aaj kya din hai", "aaj ki tareekh kya hai")) {
            assertTrue(heard, (Commands.parse(heard) as? Command.Say)?.text?.startsWith("Today is") == true)
        }
    }
}
