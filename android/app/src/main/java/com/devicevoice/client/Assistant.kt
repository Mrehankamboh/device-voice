package com.devicevoice.client

import android.content.Context
import java.util.concurrent.Executors

object Assistant {
    /** Commands run off the main thread: contact lookups and web requests must not block the UI or the service. */
    private val worker = Executors.newSingleThreadExecutor { task -> Thread(task, "voice-assistant").apply { isDaemon = true } }

    /** Runs [text] on a background thread and calls [done] there with the spoken reply. */
    fun run(context: Context, text: String, done: (String) -> Unit) {
        worker.execute {
            val spoken = try {
                answer(context, Commands.parse(text))
            } catch (_: Exception) {
                "I couldn't do that."
            }
            done(spoken)
        }
    }

    private fun answer(context: Context, command: Command): String {
        return when (command) {
            is Command.Play -> {
                val url = try {
                    PhoneActions.youtubeWatch(command.query)
                } catch (_: Exception) {
                    null
                }
                val named = command.query != "popular songs" && !command.query.startsWith("__id__")
                when {
                    url == null -> "I couldn't do that."
                    else -> when (PhoneActions.openUrl(context, url, "YouTube")) {
                        Opened.YES -> if (named) "Playing ${command.query} on YouTube." else "Playing a song on YouTube."
                        Opened.TAP -> tapReply("YouTube")
                        Opened.NO -> "I couldn't open YouTube."
                    }
                }
            }
            is Command.Weather -> try {
                PhoneActions.weather(command.place)
            } catch (_: Exception) {
                "I couldn't do that."
            }
            is Command.Fact -> try {
                PhoneActions.fact(command.query)
            } catch (_: Exception) {
                "I couldn't do that."
            }
            is Command.Say -> command.text
            Command.OpenWhatsApp -> reply(PhoneActions.openWhatsApp(context), "WhatsApp", "Opened WhatsApp.", "WhatsApp is not installed.")
            is Command.Chat -> openChat(context, command.who)
            is Command.Call -> placeCall(context, command.who)
            is Command.WhatsAppMessage -> sendWhatsApp(context, command.who, command.message)
            is Command.OpenUrl -> reply(PhoneActions.openUrl(context, command.url, command.label), command.label, "Opened ${command.label}.", "I couldn't open ${command.label}.")
            is Command.OpenApp -> reply(PhoneActions.openNamedApp(context, command.name), command.name, "Opened ${command.name}.", "I couldn't find ${command.name}.")
            is Command.Excel -> if (PhoneActions.saveNote(context, command.detail)) "Saved in notes." else "I couldn't save that note."
            is Command.Volume -> {
                PhoneActions.volume(context, command.up)
                if (command.up) "Volume up." else "Volume down."
            }
            Command.Next -> {
                PhoneActions.nextTrack(context)
                "Next song."
            }
            is Alarm -> Control.alarm(context, command)
            is Timer -> Control.timer(context, command)
            is Torch -> Control.torch(context, command.on)
            is Media -> Control.media(context, command.action)
            is VolumeLevel -> Control.volume(context, command.percent)
            is Brightness -> Control.brightness(context, command)
            is Ringer -> Control.ringer(context, command.mode)
            Battery -> Control.battery(context)
            is Navigate -> Control.navigate(context, command.place)
            is Camera -> Control.camera(context, command.selfie)
            is Toggle -> Control.toggle(context, command)
            is Sms -> when (val found = resolve(context, command.who)) {
                is Who.Reply -> found.text
                is Who.Number -> Control.sms(context, found.number, found.label, command.message)
            }
            is SystemAction -> Control.system(context, command.action)
            is Tap -> Control.tap(context, command.label)
            is Type -> Control.type(context, command.text)
            Help -> Control.help()
        }
    }

    private fun reply(result: Opened, label: String, yes: String, no: String): String = when (result) {
        Opened.YES -> yes
        Opened.TAP -> tapReply(label)
        Opened.NO -> no
    }

    private fun tapReply(label: String) = "Tap the notification to open $label."

    /** A typed or spoken number is used as is; otherwise the contact must match one person. */
    private sealed class Who {
        data class Number(val label: String, val number: String) : Who()
        data class Reply(val text: String) : Who()
    }

    private fun resolve(context: Context, who: String): Who {
        PhoneActions.normalizePhone(who)?.let { return Who.Number(who.trim(), it) }
        return when (val match = PhoneActions.findContact(context, who)) {
            is ContactMatch.Found -> Who.Number(match.name, match.number)
            is ContactMatch.Ambiguous -> Who.Reply(whichOne(who, match.names))
            ContactMatch.NoPermission -> Who.Reply("Open Voice and allow contacts, then ask again.")
            ContactMatch.None -> Who.Reply("I could not find $who in your contacts.")
        }
    }

    private fun whichOne(who: String, names: List<String>): String {
        val shown = names.take(3)
        val list = if (shown.size == 1) shown[0] else shown.dropLast(1).joinToString(", ") + " or " + shown.last()
        return "Which $who: $list?"
    }

    private fun sendWhatsApp(context: Context, who: String, message: String): String {
        val target = when (val found = resolve(context, who)) {
            is Who.Reply -> return found.text
            is Who.Number -> found
        }
        return reply(
            PhoneActions.openWhatsAppText(context, target.number, message),
            "WhatsApp",
            "Opened WhatsApp for ${target.label}.",
            "WhatsApp is not installed."
        )
    }

    private fun openChat(context: Context, who: String): String {
        val target = when (val found = resolve(context, who)) {
            is Who.Reply -> return found.text
            is Who.Number -> found
        }
        return reply(
            PhoneActions.openWhatsAppChat(context, target.number),
            "the ${target.label} chat",
            "Opened the ${target.label} chat in WhatsApp.",
            "WhatsApp is not installed."
        )
    }

    private fun placeCall(context: Context, who: String): String {
        val target = when (val found = resolve(context, who)) {
            is Who.Reply -> return if (found.text.startsWith("I could not find")) "I could not find a number for $who." else found.text
            is Who.Number -> found
        }
        return reply(
            PhoneActions.dial(context, target.number),
            "the dialer for ${target.label}",
            "Opening the dialer for ${target.label}.",
            "I could not open the phone dialer."
        )
    }
}
