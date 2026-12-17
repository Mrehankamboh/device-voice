package com.devicevoice.client

import android.content.Context
import kotlin.concurrent.thread

object Assistant {
    fun run(context: Context, text: String, done: (String) -> Unit) {
        val command = Commands.parse(text)
        if (command is Command.Play) {
            thread {
                val url = try {
                    PhoneActions.youtubeWatch(command.query)
                } catch (_: Exception) {
                    null
                }
                val spoken = when {
                    url == null -> "I couldn't do that."
                    !PhoneActions.openUrl(context, url) -> "I couldn't open YouTube."
                    command.query == "popular songs" || command.query.startsWith("__id__") -> "Playing a song on YouTube."
                    else -> "Playing ${command.query} on YouTube."
                }
                done(spoken)
            }
            return
        }
        if (command is Command.Weather || command is Command.Fact) {
            thread {
                val spoken = try {
                    when (command) {
                        Command.Weather -> PhoneActions.weather()
                        is Command.Fact -> PhoneActions.fact(command.query)
                        else -> "I couldn't do that."
                    }
                } catch (_: Exception) {
                    "I couldn't do that."
                }
                done(spoken)
            }
            return
        }
        done(local(context, command))
    }

    private fun local(context: Context, command: Command): String {
        return when (command) {
            is Command.Say -> command.text
            Command.OpenWhatsApp -> if (PhoneActions.openWhatsApp(context)) "Opened WhatsApp." else "WhatsApp is not installed."
            is Command.Chat -> openChat(context, command.who)
            is Command.Call -> placeCall(context, command.who)
            is Command.WhatsAppMessage -> sendWhatsApp(context, command.who, command.message)
            is Command.OpenUrl -> if (PhoneActions.openUrl(context, command.url)) "Opened ${command.label}." else "I couldn't open ${command.label}."
            is Command.OpenApp -> if (PhoneActions.openNamedApp(context, command.name)) "Opened ${command.name}." else "I couldn't find ${command.name}."
            is Command.Excel -> if (PhoneActions.saveNote(context, command.detail)) "Saved in notes." else "I couldn't save that note."
            is Command.Volume -> {
                PhoneActions.volume(context, command.up)
                if (command.up) "Volume up." else "Volume down."
            }
            Command.Next -> {
                PhoneActions.nextTrack(context)
                "Next song."
            }
            Command.Weather, is Command.Fact, is Command.Play -> "Working."
        }
    }

    private fun sendWhatsApp(context: Context, who: String, message: String): String {
        val number = PhoneActions.normalizePhone(who) ?: PhoneActions.findContactNumber(context, who)
        if (number == null) return "I could not find $who in your contacts."
        return if (PhoneActions.openWhatsAppText(context, number, message)) "Opened WhatsApp for $who." else "WhatsApp is not installed."
    }

    private fun openChat(context: Context, who: String): String {
        val number = PhoneActions.normalizePhone(who) ?: PhoneActions.findContactNumber(context, who)
        if (number == null) return "I could not find $who in your contacts."
        return if (PhoneActions.openWhatsAppChat(context, number)) "Opened the $who chat in WhatsApp." else "WhatsApp is not installed."
    }

    private fun placeCall(context: Context, who: String): String {
        val number = PhoneActions.normalizePhone(who) ?: PhoneActions.findContactNumber(context, who)
        if (number == null) return "I could not find a number for $who."
        return if (PhoneActions.dial(context, number)) "Opening the dialer for $number." else "I could not open the phone dialer."
    }
}
