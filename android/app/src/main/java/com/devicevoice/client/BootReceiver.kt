package com.devicevoice.client

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_BOOT_COMPLETED) return
        val prefs = WakeService.prefs(context)
        if (!prefs.getBoolean(WakeService.WAKE, false) || prefs.getBoolean(WakeService.USER_OFF, false)) return
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return
        // Android 14 and later refuse a microphone foreground service started from BOOT_COMPLETED.
        // Ask the user to tap once; Voice then starts Hey Nova from the foreground.
        if (Build.VERSION.SDK_INT >= 34) {
            askToTurnOn(context)
            return
        }
        try {
            context.startForegroundService(Intent(context, WakeService::class.java))
        } catch (_: Exception) {
            askToTurnOn(context)
        }
    }

    companion object {
        private const val CHANNEL = "nova-boot"
        const val NOTIFICATION = 9

        /** Asks for one tap on a notification, which opens Voice and starts Hey Nova from the foreground. */
        fun askToTurnOn(context: Context) {
            val prefs = WakeService.prefs(context)
            if (prefs.getBoolean(WakeService.USER_OFF, false)) return
            val notifications = NotificationManagerCompat.from(context)
            if (!notifications.areNotificationsEnabled()) return
            if (Build.VERSION.SDK_INT >= 26) {
                val channel = NotificationChannel(CHANNEL, "Turn on Hey Nova", NotificationManager.IMPORTANCE_DEFAULT)
                context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
            }
            val open = PendingIntent.getActivity(
                context,
                3,
                Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            val notification = NotificationCompat.Builder(context, CHANNEL)
                .setContentTitle("Voice")
                .setContentText("Tap to turn on Hey Nova")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setAutoCancel(true)
                .setContentIntent(open)
                .build()
            try {
                notifications.notify(NOTIFICATION, notification)
            } catch (_: SecurityException) {
            }
        }
    }
}
