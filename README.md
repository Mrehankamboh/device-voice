# device-voice

A voice and text assistant that stays on this Windows PC. It opens an allowlisted set of apps and sites, answers time, date, weather, and short facts, and can open a WhatsApp chat or a phone dialer from a saved contact. Nothing here calls a paid API, a paid host, or a paid database.

The repository holds two assistants. They do not share a process, a port, or an account.

| App | Start here | What you get |
| --- | --- | --- |
| Windows Voice | `Voice.cmd` in this folder | The window in use today, plus the older phone APK |
| Voice platform | `platform/` | Newer desktop window, local API, notes, memory, and reminders |

Node.js 20 or newer is required. Install the free LTS from [nodejs.org](https://nodejs.org).

## Windows Voice

This is the assistant that opens in Microsoft Edge. Speech and commands run on the PC. The page is served only on `127.0.0.1`.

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
- Open a named WhatsApp chat, or send a WhatsApp message to a saved contact
- Call a saved contact or a spoken number

Contacts come from `contacts.json` in this folder, or from Windows Contacts. Copy `contacts.example.json` to `contacts.json` and put real names there. `contacts.json` is gitignored.

```json
[{ "name": "Ali", "phone": "03001234567" }]
```

### Phone APK

`android/Voice.apk` is the matching phone app, package `com.devicevoice.client`. Install that file on the phone. It does not need a pairing step with the PC. It is not the newer platform app below.

### Boundaries

The Windows process does not run a general shell. It does not type into password fields. Web lookups are limited to YouTube, wttr.in, DuckDuckGo, and Wikipedia. Tests in this repo must not place a live call.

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

Edit `apps\backend\.env`. Set `SESSION_SECRET` to a random string of at least 16 characters. Leave `GEMINI_API_KEY` empty. Do not point `DATABASE_URL` at a hosted database. Do not commit `.env`.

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
- A short web answer from DuckDuckGo’s instant-answer API

General chat needs `GEMINI_API_KEY` in the backend `.env`. Sharing questions with Gemini stays off until you turn on **Share questions** in settings. Free-tier Gemini may use prompts to improve Google’s products. If the free daily quota is used up, the app says so and does not try a paid model.

### Speech on this PC

whisper.cpp, Piper, and openWakeWord are optional local programs. They are not downloaded by setup. Until those files exist:

- Speech-to-text reports that whisper.cpp is missing
- Spoken replies use the Windows voice
- The wake word stays off, and the microphone button still works

Paths for those programs belong in `.env` (`WHISPER_BIN`, `WHISPER_MODEL`, `PIPER_BIN`, `PIPER_MODEL`, `OPENWAKEWORD_PYTHON`, `OPENWAKEWORD_SCRIPT`). `LOCAL_AI_URL` is accepted only for `http://127.0.0.1` or `http://localhost`.

### Windows installer

From `platform/apps/desktop`, after the API is running:

```bat
npm run pack
```

electron-builder writes an unsigned NSIS installer. SmartScreen may warn on first launch. The app does not download updates. Install a newer build by running the new installer on this computer. `release/` is gitignored, so installers are not in the GitHub repo.

The window loads packaged files from `app://voice/`. Context isolation stays on, Node stays out of the page, and new windows are blocked.

### Phone project

`platform/apps/mobile` is the newer phone UI, package `com.devicevoice.assistant`. It is not `android/Voice.apk`.

A browser preview, from `platform`:

```bat
npm run web -w @voice/mobile
```

That opens `http://127.0.0.1:8081`. It is a preview, not an installed phone app.

An Android debug APK for this package was not built. This PC has no JDK, Android SDK, or `adb`. An iOS build needs a Mac and Xcode. App Store, TestFlight, and a year-long device install need the Apple Developer Program, which costs money and was not used. The microphone on iOS works only while the app is open.

### Checks

From `platform`:

```bat
npm run typecheck
npm run test:unit -w @voice/backend
npm test -w @voice/mobile
```

`npm run test:e2e -w @voice/backend` needs the API and database running. The longer live checks are `apps/backend/test/phase7.live.ts` and `apps/backend/test/security.live.ts`. Do not hammer login. Auth routes allow 8 requests per minute per address.

## Layout

```
device-voice/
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
- Rate limits sit on the API. Auth is tighter than the other routes.
- Browser origins are the local desktop and preview ports. Extra origins in `CORS_ORIGINS` must be `https://`.
- Sensitive actions ask for confirmation. Cancel is the default.
- Deleting the account removes that user’s rows. Clearing history removes conversations.
- Logs strip API keys, bearer tokens, and database URLs.
- Do not put `GEMINI_API_KEY`, `SESSION_SECRET`, or `contacts.json` in git.

## Current limits

This is a local build, not a production release.

- No public URL. A store build of the new phone app would need an HTTPS API, and none was added.
- No automatic updates, and the Windows installer is unsigned.
- whisper.cpp, Piper, and openWakeWord are not installed.
- General chat stays unavailable until a free-tier Gemini key is in the backend `.env`.
- The new Android APK and the iOS app were not compiled or installed from this PC.
- Spoken replies on this PC use the English Windows voices that are installed here.

The run that produced those results is written up in [docs/phase-7.md](docs/phase-7.md). The layout decision is in [docs/phase-0-architecture.md](docs/phase-0-architecture.md). Phone limits are in [docs/phase-4-mobile.md](docs/phase-4-mobile.md).

## Landing page

The Voice landing page is in `landing/`. Live page: https://voiceaiassistant.vercel.app

From that folder, run `node server.cjs` and open http://127.0.0.1:4173.
