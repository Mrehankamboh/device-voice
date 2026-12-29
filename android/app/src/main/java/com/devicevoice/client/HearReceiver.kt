package com.devicevoice.client

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * A test hook over USB: hands Hey Nova the words a speech recognizer would have heard, so the whole
 * path after hearing (wake phrase, chime, command, spoken reply, listening again) can be checked on a
 * phone or emulator without speaking.
 *
 *     adb shell am broadcast -n com.devicevoice.client/.HearReceiver --es text "hey nova what time is it"
 *
 * Only the adb shell can send it: the receiver requires the DUMP permission, which apps cannot hold.
 */
class HearReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val guesses = intent.getStringArrayExtra("guesses")?.toList()
            ?: intent.getStringExtra("text")?.let { listOf(it) }
            ?: return
        WakeService.hear(guesses)
    }
}
