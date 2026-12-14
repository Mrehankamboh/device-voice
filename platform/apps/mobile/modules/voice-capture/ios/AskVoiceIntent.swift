import AppIntents

struct AskVoiceIntent: AppIntent {
  static var title: LocalizedStringResource = "Ask Voice"
  static var description = IntentDescription("Opens Voice. The microphone works only while the app is on screen.")
  static var openAppWhenRun: Bool = true

  func perform() async throws -> some IntentResult {
    .result()
  }
}

struct VoiceShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AskVoiceIntent(),
      phrases: ["Ask \(.applicationName)"],
      shortTitle: "Ask Voice",
      systemImageName: "mic"
    )
  }
}
