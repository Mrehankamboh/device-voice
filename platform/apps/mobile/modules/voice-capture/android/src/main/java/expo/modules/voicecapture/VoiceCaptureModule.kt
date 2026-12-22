package expo.modules.voicecapture

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.os.Build
import android.media.AudioRecord
import android.media.MediaRecorder
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean

class VoiceCaptureModule : Module() {
  private val stop = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("VoiceCapture")

    // Returns false instead of crashing when Android refuses the microphone service:
    // no RECORD_AUDIO permission (SecurityException on Android 14+) or the app is in the background.
    Function("startForeground") { message: String ->
      val context = appContext.reactContext ?: return@Function false
      if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        return@Function false
      }
      val intent = Intent(context, VoiceForegroundService::class.java)
      intent.putExtra("text", message)
      try {
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
        true
      } catch (_: Exception) {
        false
      }
    }

    Function("stopForeground") {
      val context = appContext.reactContext ?: return@Function null
      context.stopService(Intent(context, VoiceForegroundService::class.java))
      VoiceForegroundService.running = false
    }

    // No local wake-word model ships with this build yet, so wake listening stays off.
    Function("wakeModelInstalled") {
      false
    }

    Function("stopRecording") {
      stop.set(true)
    }

    // Deletes a recording made by recordWav once it has been uploaded. Only files this module wrote are touched.
    Function("deleteRecording") { path: String ->
      val context = appContext.reactContext ?: return@Function false
      val file = File(path)
      val inCache = file.parentFile?.canonicalPath == context.cacheDir.canonicalPath
      if (!inCache || !file.name.startsWith("speech-") || !file.name.endsWith(".wav")) return@Function false
      file.delete()
    }

    AsyncFunction("requestPermission") { promise: Promise ->
      val context = appContext.reactContext
      val granted = context?.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
      promise.resolve(granted)
    }

    AsyncFunction("recordWav") { maxMs: Int, appActive: Boolean, promise: Promise ->
      if (!appActive && !VoiceForegroundService.running) {
        promise.reject("E_BACKGROUND", "Android can record in the background only while the Voice notification is showing.", null)
        return@AsyncFunction
      }
      val context = appContext.reactContext
      if (context?.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        promise.reject("E_MIC", "Microphone permission is blocked.", null)
        return@AsyncFunction
      }
      stop.set(false)
      Thread {
        try {
          promise.resolve(record(maxMs.coerceIn(500, 8000)))
        } catch (error: Exception) {
          promise.reject("E_RECORD", error.message, error)
        }
      }.start()
    }
  }

  private fun record(maxMs: Int): String {
    val rate = 16000
    val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val recorder = AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, min * 2)
    recorder.startRecording()
    val pcm = ByteArrayOutputStream()
    val buffer = ByteArray(min)
    val deadline = System.currentTimeMillis() + maxMs
    try {
      while (System.currentTimeMillis() < deadline && !stop.get()) {
        val count = recorder.read(buffer, 0, buffer.size)
        if (count > 0) pcm.write(buffer, 0, count)
      }
    } finally {
      recorder.stop()
      recorder.release()
    }
    val context = appContext.reactContext ?: throw IllegalStateException("The app is not running.")
    // A new file per recording, so a second recording never overwrites one that is still uploading.
    val file = File.createTempFile("speech-", ".wav", context.cacheDir)
    FileOutputStream(file).use { stream -> stream.write(wav(pcm.toByteArray(), rate)) }
    return file.absolutePath
  }

  private fun wav(pcm: ByteArray, rate: Int): ByteArray {
    val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
    header.put("RIFF".toByteArray())
    header.putInt(36 + pcm.size)
    header.put("WAVE".toByteArray())
    header.put("fmt ".toByteArray())
    header.putInt(16)
    header.putShort(1)
    header.putShort(1)
    header.putInt(rate)
    header.putInt(rate * 2)
    header.putShort(2)
    header.putShort(16)
    header.put("data".toByteArray())
    header.putInt(pcm.size)
    return header.array() + pcm
  }
}
