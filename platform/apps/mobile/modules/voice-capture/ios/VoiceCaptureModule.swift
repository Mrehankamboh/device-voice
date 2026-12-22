import ExpoModulesCore
import AVFoundation
import UIKit

public class VoiceCaptureModule: Module {
  private let engine = AVAudioEngine()
  private var samples = Data()
  private var recording = false

  public func definition() -> ModuleDefinition {
    Name("VoiceCapture")

    Function("startForeground") { (_: String) -> Bool in
      false
    }

    Function("stopForeground") {}

    Function("wakeModelInstalled") { () -> Bool in
      false
    }

    Function("stopRecording") {
      self.recording = false
    }

    // Deletes a recording made by recordWav once it has been uploaded. Only files this module wrote are touched.
    Function("deleteRecording") { (path: String) -> Bool in
      let url = URL(fileURLWithPath: path)
      let tmp = FileManager.default.temporaryDirectory.standardizedFileURL.path
      let name = url.lastPathComponent
      guard url.deletingLastPathComponent().standardizedFileURL.path == tmp,
            name.hasPrefix("speech-"), name.hasSuffix(".wav") else { return false }
      return (try? FileManager.default.removeItem(at: url)) != nil
    }

    AsyncFunction("requestPermission") { (promise: Promise) in
      AVAudioSession.sharedInstance().requestRecordPermission { allowed in
        promise.resolve(allowed)
      }
    }

    AsyncFunction("recordWav") { (maxMs: Int, appActive: Bool, promise: Promise) in
      let active = appActive && UIApplication.shared.applicationState == .active
      if !active {
        promise.reject("E_BACKGROUND", "iOS only uses the microphone while Voice is open. It cannot listen in the background.")
        return
      }
      AVAudioSession.sharedInstance().requestRecordPermission { allowed in
        if !allowed {
          promise.reject("E_MIC", "Microphone permission is blocked.")
          return
        }
        DispatchQueue.global(qos: .userInitiated).async {
          do {
            let path = try self.capture(maxMs: max(500, min(maxMs, 8000)))
            promise.resolve(path)
          } catch {
            promise.reject("E_RECORD", error.localizedDescription)
          }
        }
      }
    }
  }

  private func capture(maxMs: Int) throws -> String {
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.record, mode: .measurement, options: [])
    try session.setActive(true)
    guard let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true) else {
      throw NSError(domain: "VoiceCapture", code: 1)
    }
    let input = engine.inputNode
    samples = Data()
    recording = true
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      guard let channel = buffer.int16ChannelData else { return }
      let count = Int(buffer.frameLength) * 2
      self.samples.append(Data(bytes: channel[0], count: count))
    }
    engine.prepare()
    try engine.start()
    let deadline = Date().addingTimeInterval(Double(maxMs) / 1000)
    while recording && Date() < deadline {
      Thread.sleep(forTimeInterval: 0.05)
    }
    engine.stop()
    input.removeTap(onBus: 0)
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("speech-\(UUID().uuidString).wav")
    try writeWav(samples, to: url)
    return url.path
  }

  private func writeWav(_ pcm: Data, to url: URL) throws {
    var data = Data()
    func text(_ value: String) { data.append(value.data(using: .ascii)!) }
    func int32(_ value: UInt32) { var little = value.littleEndian; data.append(Data(bytes: &little, count: 4)) }
    func int16(_ value: UInt16) { var little = value.littleEndian; data.append(Data(bytes: &little, count: 2)) }
    text("RIFF")
    int32(UInt32(36 + pcm.count))
    text("WAVE")
    text("fmt ")
    int32(16)
    int16(1)
    int16(1)
    int32(16000)
    int32(32000)
    int16(2)
    int16(16)
    text("data")
    int32(UInt32(pcm.count))
    data.append(pcm)
    try data.write(to: url)
  }
}
