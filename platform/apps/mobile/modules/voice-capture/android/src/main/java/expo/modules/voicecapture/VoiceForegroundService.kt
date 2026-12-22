package expo.modules.voicecapture

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

class VoiceForegroundService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Android 14+ throws SecurityException for a microphone service without RECORD_AUDIO.
    // VoiceCaptureModule checks first; this guard covers a permission revoked in between.
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      running = false
      stopSelf()
      return START_NOT_STICKY
    }
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) {
      val channel = NotificationChannel(CHANNEL, "Microphone", NotificationManager.IMPORTANCE_DEFAULT)
      channel.description = "Shown while Voice is allowed to listen."
      manager.createNotificationChannel(channel)
    }
    val text = intent?.getStringExtra("text") ?: "Microphone is on. Open Voice to stop listening."
    val notification = if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(this, CHANNEL)
        .setContentTitle("Voice")
        .setContentText(text)
        .setSmallIcon(android.R.drawable.ic_btn_speak_now)
        .setOngoing(true)
        .build()
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
        .setContentTitle("Voice")
        .setContentText(text)
        .setSmallIcon(android.R.drawable.ic_btn_speak_now)
        .setOngoing(true)
        .build()
    }
    try {
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (_: Exception) {
      // SecurityException or ForegroundServiceStartNotAllowedException: stop instead of crashing the app.
      running = false
      stopSelf()
      return START_NOT_STICKY
    }
    running = true
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    super.onDestroy()
  }

  companion object {
    const val CHANNEL = "voice-mic"
    const val NOTIFICATION_ID = 41
    @Volatile var running: Boolean = false
  }
}
