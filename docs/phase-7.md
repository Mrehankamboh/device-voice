# Phase 7 — Local build, setup, and test report

This PC can run the Windows app and the local backend. It cannot produce an Android APK or an iOS build. Nothing here was deployed to a hosting provider, and no payment method was added.

The app is not production-ready. The notes below say what was actually run on 14 December 2026.

## 1. Windows application build

Built with free Electron 33.4.11 and electron-builder 25.1.8. The window loads the packaged UI from `app://voice/`. Context isolation stays on, Node stays out of the page, and new windows are blocked.

- Current installer: `device-voice/platform/apps/desktop/release/checked/Voice Setup 0.1.0.exe`
- Unpacked app: `device-voice/platform/apps/desktop/release/checked/win-unpacked/Voice.exe`
- Earlier install: `device-voice/platform/apps/desktop/release/installed/Voice.exe` (built before the profile fix)
- Rebuild: from `device-voice/platform/apps/desktop`, run `npm run pack`

The installer is not code-signed. A paid Windows certificate was not used. SmartScreen may warn before the first launch.

## 2. Android APK

A debug APK for `com.devicevoice.assistant` was not created. This PC has no Java, no Android SDK, and no `adb`. Installing the free Android command-line tools is roughly 1 GB and was not started.

The older `device-voice/android` Voice.apk is a different app (`com.devicevoice.client`). It is not this assistant and was not replaced.

A phone install, microphone permission, voice capture, and notification test were not run, because there is no APK and no device connection.

## 3. iOS build preparation

The phone project is ready to open on a Mac. It is not compiled here.

- App: `device-voice/platform/apps/mobile`
- Bundle id: `com.devicevoice.assistant`
- Deployment target: iOS 16
- Microphone reason: already set in `app.json` (`NSMicrophoneUsageDescription`)
- Background audio: not enabled. The mic works only while the app is open.
- Shortcut: `voice://listen` and the Ask Voice intent in `modules/voice-capture/ios/AskVoiceIntent.swift`. A Mac prebuild must add that file to the Xcode target.

Signing and distribution:

- Xcode is free on a Mac. This Windows PC has no Xcode and no iOS simulator, so the app was not launched on a simulator or a phone.
- A free Apple ID can be enough for a personal simulator or a short device install, with Apple's own limits.
- App Store, TestFlight, and a normal year-long device install need the Apple Developer Program. That membership costs money (about $99 per year). It was not purchased. Do not treat TestFlight or the App Store as a free step.

## 4. Backend setup

The API is local only: `http://127.0.0.1:3040`. Swagger is at `http://127.0.0.1:3040/docs`.

From `device-voice/platform/apps/backend`:

1. Copy `.env.example` to `.env`.
2. Put a long random value in `SESSION_SECRET` (at least 16 characters). Leave `GEMINI_API_KEY` empty until you have a free-tier key.
3. Start PostgreSQL with `npm run db:up`.
4. Apply the schema with `npx prisma migrate deploy`.
5. Seed the local sample account with `npm run seed` on a new database.
6. Start the API with `npm start`.

The sample account is `demo@voice.local` / `demo` / name Rehan. It exists only on this computer.

## 5. Database setup

PostgreSQL is not a Windows service. The backend starts a free local server with embedded-postgres on `127.0.0.1:5432`, database `voice`, user `voice`. Data stays in `apps/backend/.pgdata`. Do not point `DATABASE_URL` at a paid host.

The baseline migration is `apps/backend/prisma/migrations/20261214140000_init`. On this PC the tables already existed from `db push`, so the migration was marked applied without wiping data. `npx prisma migrate status` reported: database schema is up to date.

On a brand-new data folder, `npx prisma migrate deploy` creates the tables. Do not run a reset.

## 6. Environment example

`device-voice/platform/apps/backend/.env.example` has the variable names and empty secrets. It includes `DATABASE_URL`, `PORT`, `SESSION_SECRET`, `GEMINI_API_KEY`, `LOCAL_AI_URL`, `LOCAL_AI_MODEL`, Whisper, Piper, `CORS_ORIGINS`, and the wake-word paths. No real API key is in that file. Do not commit `.env`.

## 7. Installation

Windows, current user, no admin:

1. Start the backend (section 4) and leave it running.
2. Run `device-voice/platform/apps/desktop/release/Voice Setup 0.1.0.exe`.
3. Choose a folder, or use the copy already installed at `release/installed`.
4. Open Voice. The window talks only to `http://127.0.0.1:3040`.

A silent test install into `release/installed` completed. The installed `Voice.exe` started, signed in, and quit after the window check.

Android and iOS have no installer in this phase.

## 8. How to use it

- The profile screen shows the account returned by the local backend. A browser preview without Electron says "Not signed in" instead of a fake profile.
- Type or use the microphone button. The listening control shows when the microphone is on. Recording does not start in the background.
- Time, date, reminders, notes, and saved memories run on this computer.
- Approved Windows apps are Notepad, Calculator, Explorer, and Settings. Settings asks for confirmation. Command Prompt, PowerShell, and arbitrary paths are refused.
- General chat needs `GEMINI_API_KEY` on the backend. Sharing stays off until you turn on Share questions. Free-tier Gemini may let Google use prompts and replies to improve its products. The app will not switch to a paid model.
- History can be cleared. Memories can be deleted. Delete account asks for the password and removes that account's data.
- Version 0.1.0 does not download updates. Install a newer build by running a new installer on this computer.

## 9. Testing report

Run on this PC against the local backend. Passed means the check completed. Not run means it was not executed.

| Check | Result |
| --- | --- |
| Packaged Windows app starts (version 0.1.0, packaged true) | Passed |
| Update mode is manual and names no download server | Passed |
| Wake word | Not installed. The app reports that openWakeWord is missing and the microphone button still works. No wake model was downloaded. |
| Installed app connects, answers the time, pauses and restores listening, lists reminders and history, speaks with the Windows voice, and interrupts | Passed. `require` is undefined in the page. |
| Allowlisted command registry: time, system info, Notepad (opened and closed), missing Gemini key, reminder, history | Passed |
| Windows playback | Passed. Speakers are present. A short "Ready." was spoken with Microsoft David and Zira, the same Windows voice path the app uses when Piper is missing. |
| Hardware microphone capture | Not run. Realtek Microphone Array is present and reports OK. The app was not given a recording and no hidden recording was started. |
| Installer silent install into `release/installed` | Passed |
| Upgrade from an older installed version | Not run. 0.1.0 is the first installer. |
| API health, Swagger `/docs` and `/docs-json`, login, profile without a password hash, settings notice, voice status, time, missing Gemini key, command parse with `executed: false`, notes, memory, reminders, history, devices | Passed |
| Prisma migration status | Passed. Schema is up to date. |
| Android debug APK, phone install, mic permission, voice, reminders, notifications | Not run. No JDK, SDK, or adb. |
| iOS simulator or device | Not run. This PC cannot compile iOS. |
| Paid hosting, billing, or monitoring | Not used. |

## 10. Known limitations

- The backend, database, and Windows app stay on this computer. There is no free public URL in this setup. A public HTTPS server would be required before a store build of the phone app could talk to the API, and no paid host was added.
- Automatic updates are not available. There is no update server.
- The Windows installer is unsigned.
- openWakeWord, whisper.cpp, and Piper are not installed. Speech-to-text is unavailable. Spoken replies use the Windows voice (English voices David and Zira on this PC).
- General questions need a free-tier Gemini key in the backend `.env`. Sharing is off until the user turns it on. Quota stays on the free tier.
- Android and iOS builds were not produced or installed here.
- Apple Developer Program, TestFlight, and the App Store cost money. They were not used.
- The phone preview at `http://localhost:8081` is a browser preview, not an installed phone app.
- The desktop page at `http://127.0.0.1:5173` stays Offline without the Electron window.
