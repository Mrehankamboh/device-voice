# voiceaiassistant

A voice and text assistant that stays on this Windows PC. It opens an allowlisted set of apps and sites, answers time, date, weather, and short facts, and can open a WhatsApp chat or a phone dialer from a saved contact. Nothing here calls a paid API, a paid host, or a paid database.

The repository holds two assistants. They do not share a process, a port, or an account.

| App | Start here | What you get |
| --- | --- | --- |
| Windows Voice | `Voice.cmd` in this folder | The window in use today, plus the older phone APK |
| Voice platform | `platform/` | Newer desktop window, local API, notes, memory, and reminders |

Node.js 20 or newer is required. Install the free LTS from [nodejs.org](https://nodejs.org).

## Download

Ready-made installers for Voice, the Hey Nova assistant. Site: https://voiceaiassistant.vercel.app

| Device | Download |
|---|---|
| Windows 10 or 11, 64-bit | [Voice-windows-x64-setup.exe](https://github.com/Mrehankamboh/voiceaiassistant/releases/latest/download/Voice-windows-x64-setup.exe) |
| Android 8.0 or newer | [Voice-android.apk](https://github.com/Mrehankamboh/voiceaiassistant/releases/latest/download/Voice-android.apk) |

Checksums are in `SHA256SUMS.txt` on each [release](https://github.com/Mrehankamboh/voiceaiassistant/releases).

**Windows:** run the installer. It installs for your account only, with no admin prompt. The build isn't code-signed, so the first time Windows shows "Windows protected your PC": click **More info**, then **Run anyway**. The first start of Voice sets up its local database, which can take a minute.

**Android:** open the APK on the phone. If Android asks, allow your browser to install unknown apps, then tap **Install**. Open Voice and allow the microphone, notifications and "Display over other apps". Hey Nova then keeps listening in the background. Set Voice to Unrestricted in the battery settings so the phone does not stop it.

## Windows Voice

This is the assistant that opens in Microsoft Edge. Commands run on the PC. The page is served only on `127.0.0.1`.

Speech recognition in the window uses Edge's built-in recognizer when it is available, and Edge sends that audio to Microsoft's online speech service. Without it, the page records a clip and the PC transcribes it with Windows' offline dictation (`scripts/transcribe.ps1`), which is less accurate. Spoken replies use the Windows voice on this PC.

```bat
Voice.cmd
```

The same start from a terminal:

```bat
npm start
```

`DEVICE_VOICE_NO_OPEN=1` starts the server and prints the local URL without opening a window.

### What you can say

English, Roman Urdu, and Urdu script all reach the same parser. A known sentence runs as a local action. It does not call a language model.

- Time and date
- Weather, and a short fact from Wikipedia
- Open Notepad, Calculator, Chrome, Edge, Settings, File Explorer, Google, Maps, Gmail, YouTube, Spotify, or WhatsApp Web
- Play, skip, or change a YouTube song
- Raise or lower the volume
- Open a named WhatsApp chat, or send a WhatsApp message to a saved contact. Voice reads the message and the contact back and sends only after you say yes (yes, haan, or ji haan) within 60 seconds
- Call a saved contact or a spoken number. An exact name or a spoken number dials and says who it is calling. A partial name asks first, and when two contacts match, Voice asks which one

Contacts come from `contacts.json` in this folder, or from Windows Contacts. Copy `contacts.example.json` to `contacts.json` and put real names there. `contacts.json` is gitignored.

```json
[{ "name": "Ali", "phone": "03001234567" }]
```

### Phone APK

`Voice.apk` in this folder is the matching phone app, package `com.devicevoice.client`. Install that file on the phone. It does not need a pairing step with the PC. It is not the newer platform app below.

The source is in `android/`. Build a new debug APK from that folder with Gradle 8.11 and JDK 17 (`gradle assembleDebug`). It is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Changes in `android/` reach the phone only after you build and install a new APK.

### Boundaries

The Windows process does not run a general shell. Command Prompt, PowerShell, Windows Terminal, Run, Registry Editor, other system tools, and Uninstall shortcuts are refused by name and by shortcut target. Sites outside the known list ask before opening, and IP addresses are refused. It does not type into password fields. The page answers only requests addressed to `127.0.0.1` or `localhost` on its own port, from its own page. Web lookups are limited to YouTube, wttr.in, DuckDuckGo, and Wikipedia. Tests in this repo must not place a live call.

```bat
npm test
```

## Voice platform

`platform/` is a separate assistant: an Electron window, a Nest API, and a React Native project. Accounts, history, notes, memory, and reminders live in a PostgreSQL database on this PC. The API listens on `http://127.0.0.1:3040`.

The Gemini key, if you add one, stays in the backend `.env`. The desktop and phone apps never receive it. The app will not switch to a paid Gemini model. Leave `GEMINI_API_KEY` empty until you have a free-tier key of your own.

### First-time setup

From `platform`:

```bat
npm install
copy apps\backend\.env.example apps\backend\.env
```

Edit `apps\backend\.env`. Set `SESSION_SECRET` to a random string of at least 32 characters, for example the output of `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. The API refuses to start with the example value or a shorter secret. Leave `GEMINI_API_KEY` empty. Do not point `DATABASE_URL` at a hosted database. Do not commit `.env`.

Start the database, apply the schema, and create the sample account:

```bat
npm run db:up -w @voice/backend
npx prisma migrate deploy --schema apps/backend/prisma/schema.prisma
npm run seed -w @voice/backend
```

PostgreSQL is not installed as a Windows service. `db:up` starts a local server on `127.0.0.1:5432` (database `voice`, user `voice`). Data stays in `platform/apps/backend/.pgdata`.

On a database that was already created with `db push`, use `npx prisma migrate status` instead of resetting. Do not run a reset.

### Run the API and the desktop window

Leave each of these running in its own terminal, from `platform`:

```bat
npm start -w @voice/backend
npm run dev -w @voice/desktop
npm run electron -w @voice/desktop
```

- API and Swagger: `http://127.0.0.1:3040` and `http://127.0.0.1:3040/docs`
- Desktop UI during development: `http://127.0.0.1:5173` inside the Electron window

The sample account is `demo@voice.local` / `demo` / name Rehan. It exists only on this computer.

Opening `http://127.0.0.1:5173` in a normal browser stays signed out. Sign-in and Windows actions go through the Electron window.

### What the platform can do without a Gemini key

These run on this PC:

- Sign in, refresh the session, and delete the account with the password
- Time, date, and system info
- Notes, reminders, and memories you choose to save
- History search, and clearing history
- Language setting: English, Urdu, or Hindi
- Open Notepad, Calculator, Explorer, or Settings. Settings asks you to confirm. Command Prompt, PowerShell, and arbitrary paths are refused
- Open an allowlisted site. An unknown address asks you to confirm
- A short web answer from DuckDuckGo or Wikipedia, weather, or news. With **Share questions** off, a question goes to those sites only when you plainly ask for a lookup ("look up …", "search for …", weather, news)

General chat needs `GEMINI_API_KEY` in the backend `.env`. Sharing questions with Gemini stays off until you turn on **Share questions** in settings. Free-tier Gemini may use prompts to improve Google’s products. If the free daily quota is used up, the app says so and does not try a paid model.

### Speech on this PC

whisper.cpp, Piper, and openWakeWord are optional local programs. They are not downloaded by setup. Until those files exist:

- Speech-to-text reports that whisper.cpp is missing
- Spoken replies use the Windows voice
- The wake word stays off, and the microphone button still works

Paths for those programs belong in `.env` (`WHISPER_BIN`, `WHISPER_MODEL`, `PIPER_BIN`, `PIPER_MODEL`, `OPENWAKEWORD_PYTHON`, `OPENWAKEWORD_SCRIPT`). `LOCAL_AI_URL` is accepted only for `http://127.0.0.1` or `http://localhost`.

### Windows installer

From `platform/apps/desktop`:

```bat
npm run release
```

This writes `release/v<version>/` at the repo root: the Windows installer, the Android APK, fixed-name copies of both, and `SHA256SUMS.txt`. The installer carries the API and a private PostgreSQL database, so the PC it is installed on needs no Node.js, database, or project folder. Its data lives in `%APPDATA%\@voice\desktop\service`.

The installer is unsigned, so SmartScreen warns on first launch (More info, then Run anyway). The app does not download updates. Install a newer build by running the new installer. `release/` is gitignored. How the files reach the site's download buttons is in [docs/RELEASING.md](docs/RELEASING.md).

The window loads packaged files from `app://voice/`. Context isolation stays on, Node stays out of the page, and new windows are blocked.

### Phone project

`platform/apps/mobile` is the newer phone UI, package `com.devicevoice.assistant`. It is not `android/Voice.apk`.

A browser preview, from `platform`:

```bat
npm run web -w @voice/mobile
```

That opens `http://127.0.0.1:8081`. It is a preview, not an installed phone app.

An Android APK for this package has not been built. It needs an Expo prebuild first. An iOS build needs a Mac and Xcode. App Store, TestFlight, and a year-long device install need the Apple Developer Program, which costs money and was not used. The microphone on iOS works only while the app is open.

### Checks

From `platform`:

```bat
npm run typecheck
npm run test:unit -w @voice/backend
npm test -w @voice/mobile
node --test apps/desktop/electron/registry.test.cjs
npm run test:e2e -w @voice/backend
```

`test:e2e` starts its own throwaway database on port 5434 and API on 3041, so it does not touch your data. `npm run test:api -w @voice/mobile` checks the phone API against a running backend (`VOICE_API` sets its address). The longer live checks are `apps/backend/test/phase7.live.ts` and `apps/backend/test/security.live.ts`. Do not hammer login. Auth routes allow 8 requests per minute per account, and 60 per minute from one address.

## Layout

```
voiceaiassistant/
  src/                     Windows Voice server
  public/                  Edge window for that server
  android/                 Voice.apk (com.devicevoice.client)
  scripts/                 Windows speech and tool scripts
  platform/
    apps/desktop/          Electron + React
    apps/mobile/           Expo / React Native
    apps/backend/          NestJS, Prisma, local PostgreSQL
    packages/shared-types/
    packages/shared-utils/
  docs/                    Architecture, mobile notes, and the phase 7 test report
```

## Security

- Both apps talk to loopback, or to a phone you already installed, not to a public host in this setup.
- Passwords are scrypt hashes. Sessions are short-lived access tokens plus rotating refresh tokens.
- Rate limits sit on the API, per account and per address. Auth is tighter than the other routes.
- The API answers only requests addressed to `127.0.0.1`, `localhost`, or `10.0.2.2` (Android emulator) on its port.
- Browser origins are the local desktop and preview ports. Extra origins in `CORS_ORIGINS` must be `https://`.
- Sensitive actions ask for confirmation. Cancel is the default.
- Deleting the account removes that user’s rows. Clearing history removes conversations.
- Logs strip API keys, bearer tokens, and database URLs.
- Do not put `GEMINI_API_KEY`, `SESSION_SECRET`, or `contacts.json` in git.

## Current limits

This is a local build, not a production release.

- No public URL. A store build of the new phone app would need an HTTPS API, and none was added.
- No automatic updates, and the Windows installer is unsigned.
- whisper.cpp, Piper, and openWakeWord are optional and are not installed by setup.
- General chat stays unavailable until a free-tier Gemini key is in the backend `.env`.
- The new Expo phone app and the iOS app were not compiled or installed from this PC.
- The API listens on `127.0.0.1` only, so a physical phone cannot reach it over Wi-Fi. The Android emulator reaches it at `10.0.2.2`.
- The Electron version (^33) is past its support window and should be upgraded.
- Spoken replies on this PC use the English Windows voices that are installed here.

The run that produced those results is written up in [docs/phase-7.md](docs/phase-7.md). The layout decision is in [docs/phase-0-architecture.md](docs/phase-0-architecture.md). Phone limits are in [docs/phase-4-mobile.md](docs/phase-4-mobile.md).

## Landing page

The Voice landing page is in `landing/`. Live page: https://voiceaiassistant.vercel.app

From that folder, run `node server.cjs` and open http://127.0.0.1:4173.
