package com.devicevoice.client

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalTime

class DeviceCommandsTest {
    private val morning = LocalTime.of(9, 0)
    private fun parse(text: String) = DeviceCommands.match(text, morning)

    @Test
    fun alarms() {
        assertEquals(Alarm(7, 0, null), parse("set an alarm for 7 a.m."))
        assertEquals(Alarm(18, 30, null), parse("alarm at 6:30 pm"))
        assertEquals(Alarm(7, 0, null), parse("wake me up at 7am"))
        assertEquals(Alarm(19, 15, null), parse("set alarm for 19:15"))
        assertEquals(Alarm(7, 30, null), parse("alarm seven thirty am"))
        assertEquals(Alarm(7, 0, null), parse("subah 7 baje ka alarm lagao"))
        assertEquals(Alarm(18, 0, null), parse("shaam 6 baje alarm lagao"))
        // At 9 AM, "alarm for 8" means 8 tonight and "alarm for 10" means 10 this morning.
        assertEquals(Alarm(20, 0, null), parse("alarm for 8"))
        assertEquals(Alarm(10, 0, null), parse("alarm for 10"))
    }

    @Test
    fun timersAndReminders() {
        assertEquals(Timer(600, null), parse("set a timer for 10 minutes"))
        assertEquals(Timer(5400, null), parse("timer for 1 hour 30 minutes"))
        assertEquals(Timer(1800, null), parse("set a timer for half an hour"))
        assertEquals(Timer(300, null), parse("5 minute ka timer lagao"))
        assertEquals(Timer(300, null), parse("paanch minute ka timer"))
        assertEquals(Timer(600, "stretch"), parse("remind me in 10 minutes to stretch"))
        assertEquals(Timer(7200, "take my medicine"), parse("remind me to take my medicine in 2 hours"))
        assertEquals(Alarm(17, 0, "call mom"), parse("remind me to call mom at 5 pm"))
    }

    @Test
    fun hardwareAndSound() {
        assertEquals(Torch(true), parse("turn on the flashlight"))
        assertEquals(Torch(false), parse("turn the torch off"))
        assertEquals(Torch(true), parse("torch jalao"))
        assertEquals(Media(MediaAction.PAUSE), parse("pause the music"))
        assertEquals(Media(MediaAction.PAUSE), parse("gaana band karo"))
        assertEquals(Media(MediaAction.PLAY), parse("resume"))
        assertEquals(Media(MediaAction.PREVIOUS), parse("previous song"))
        assertEquals(VolumeLevel(0), parse("mute"))
        assertEquals(VolumeLevel(40), parse("set volume to 40%"))
        assertEquals(VolumeLevel(100), parse("max volume"))
        assertEquals(Brightness(null, true), parse("increase brightness"))
        assertEquals(Brightness(70, true), parse("brightness 70 percent"))
        assertEquals(Ringer(RingerMode.SILENT), parse("put the phone on silent"))
        assertEquals(Ringer(RingerMode.VIBRATE), parse("vibrate mode"))
        assertEquals(Ringer(RingerMode.DND_ON), parse("turn on do not disturb"))
        assertEquals(Battery, parse("how much battery is left"))
        assertEquals(Battery, parse("battery kitni hai"))
    }

    @Test
    fun settingsSwitches() {
        assertEquals(Toggle(Setting.WIFI, false), parse("turn off wifi"))
        assertEquals(Toggle(Setting.BLUETOOTH, true), parse("turn bluetooth on"))
        assertEquals(Toggle(Setting.WIFI, true), parse("wifi on karo"))
        assertEquals(Toggle(Setting.AIRPLANE, true), parse("turn on airplane mode"))
        assertEquals(Toggle(Setting.LOCATION, null), parse("open location settings"))
    }

    @Test
    fun screenControl() {
        assertEquals(SystemAction(GlobalAction.HOME), parse("go home"))
        assertEquals(SystemAction(GlobalAction.BACK), parse("go back"))
        assertEquals(SystemAction(GlobalAction.RECENTS), parse("show recent apps"))
        assertEquals(SystemAction(GlobalAction.NOTIFICATIONS), parse("open notifications"))
        assertEquals(SystemAction(GlobalAction.LOCK), parse("lock the phone"))
        assertEquals(SystemAction(GlobalAction.SCREENSHOT), parse("take a screenshot"))
        assertEquals(SystemAction(GlobalAction.SCROLL_DOWN), parse("scroll down"))
        assertEquals(Tap("Send"), parse("tap Send"))
        assertEquals(Tap("OK"), parse("press the OK button"))
        assertEquals(Tap("Settings"), parse("Settings pe click karo"))
        assertEquals(Type("hello how are you"), parse("type hello how are you"))
    }

    @Test
    fun placesCameraAndTexts() {
        assertEquals(Navigate("Lahore airport"), parse("navigate to Lahore airport"))
        assertEquals(Navigate("Liberty Market"), parse("Liberty Market ka rasta batao"))
        assertEquals(Camera(false), parse("take a photo"))
        assertEquals(Camera(true), parse("take a selfie"))
        assertEquals(Sms("Ali", "I'm on my way"), parse("text Ali saying I'm on my way"))
        assertEquals(Sms("Ammi", "main aa raha hoon"), parse("Ammi ko sms karo ke main aa raha hoon"))
        assertEquals(Help, parse("what can you do"))
    }

    @Test
    fun olderCommandsAreLeftAlone() {
        for (text in listOf("what time is it", "call Ali", "play believer on youtube", "open youtube", "volume up",
                "next song", "write Ali in whatsapp search", "message Ali on whatsapp hello", "what is the weather")) {
            assertNull(text, parse(text))
        }
    }

    @Test
    fun theParserRoutesDeviceCommandsFirst() {
        // "baje" used to be read as "what time is it".
        assertEquals(Alarm::class, Commands.parse("subah 7 baje alarm lagao")::class)
        assertEquals(Command.Call("Ali"), Commands.parse("call Ali"))
        assertEquals(SystemAction(GlobalAction.HOME), Commands.parse("Hey Nova go home"))
    }
}
