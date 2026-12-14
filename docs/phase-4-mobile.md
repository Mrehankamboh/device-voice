# Phase 4 — Android and iOS

The phone app is `device-voice/platform/apps/mobile`. It signs in to the Nest backend, sends chat there, and never holds a Gemini API key. Development talks to `http://127.0.0.1:3040` (Android emulator: `http://10.0.2.2:3040`). A release build requires HTTPS and rejects a local address.

Speech-to-text is whisper.cpp on this computer. Text-to-speech is Piper when the model is installed, and the phone's own voice otherwise. Neither path uses a paid speech service. whisper.cpp and Piper are not installed on this PC, so those calls return a clear unavailable message.

## Android

- The microphone button asks for `RECORD_AUDIO` and shows a Recording pill while audio is captured.
- Background listening starts a microphone foreground service with an ongoing notification. It is off until the user turns it on. The service is `START_NOT_STICKY` and does not start on boot.
- A wake word runs only while that notification is visible and a local model is installed. No model is installed, so the wake word stays off. The microphone button still works while the app is open.
- Package id is `com.devicevoice.assistant`, separate from the existing `Voice.apk`.

## iOS

- The microphone works only while Voice is the open app. There is no background audio mode and no always-listening wake word.
- The Ask Voice App Intent and the `voice://listen` shortcut open the app. Recording starts only after the app is on screen.
- The intent source is `modules/voice-capture/ios/AskVoiceIntent.swift`. A Mac prebuild adds it to the Xcode target. This Windows PC cannot compile or run the iOS app.

## What was run on this PC

Android and iOS were tested as two separate API clients against the local backend: sign-in, device sync, date or time, reminders, history, interrupt, and the Piper fallback. Platform rules were tested in `platform.test.ts`. In the browser at `http://localhost:8081`, the shared screens signed in, answered the time, listed history and reminders, and turned listening off and back on. `adb` is not available on this PC, so the Android app was not installed on an emulator. This Windows PC cannot compile or launch the iOS simulator.
