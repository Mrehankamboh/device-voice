package com.devicevoice.client

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_BOOT_COMPLETED) return
        val allowed = context.getSharedPreferences(WakeService.PREFS, Context.MODE_PRIVATE).getBoolean(WakeService.WAKE, false)
        if (!allowed) return
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return
        context.startForegroundService(Intent(context, WakeService::class.java))
    }
}
