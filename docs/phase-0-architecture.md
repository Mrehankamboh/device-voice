# Phase 0 — Architecture plan

Status: waiting for approval. No application code in this phase.

Checked 14 Dec 2026 against the project on disk and Google’s Gemini API rate-limit page: https://ai.google.dev/gemini-api/docs/rate-limits

## What already exists

Two assistants already run. They do not call Gemini.

| Piece | Where | What it does |
| --- | --- | --- |
| Windows Voice | `device-voice` Node server and Edge window | Text and voice, local commands, allowlisted Windows actions |
| Android Voice | `device-voice/android`, file `Voice.apk` | Same commands on the phone, no pairing |
| Unfinished shell | `device-voice/platform` | Nest, Electron, and Expo files from a stopped setup. Database file is SQLite, not PostgreSQL. Install was stopped. Do not treat this as finished. |

The working Windows app and the APK stay until a later phase copies their behavior. This plan does not delete them.

## Free-only rule

Paid APIs, paid hosting, and paid databases are out.

- Gemini is allowed only on the Free tier.
- The backend must never turn on Google billing, never add prepaid credit, and never switch to Tier 1, 2, or 3. Google upgrades a project when billing is added. This project must not add it.
- If a call returns a quota error, the assistant says the free limit was hit. It does not retry on a paid model.
- The API key lives only in the backend `.env` on this PC. Desktop and mobile never receive it.
- PostgreSQL runs on this PC. No Neon, Supabase, or other hosted database.
- Speech uses local whisper.cpp and Piper on the PC. Wake word uses openWakeWord only where it can run for free.

## Gemini models, as of this check

Google’s rate-limit page does not publish one fixed free quota for every text model. It says the exact RPM, TPM, and RPD for a project are shown in AI Studio, quotas are per project, and the daily cap resets at midnight Pacific time. Those numbers must be read again in AI Studio on the day implementation starts.

From that official page on 14 Dec 2026:

| Model | Free tier |
| --- | --- |
| `gemini-transcribe-1` | 30 requests/minute, 100,000 tokens/minute, 300 requests/day |
| `gemini-4-live` | Free token cap is listed. Requests per minute are “Not set”. Do not use this in the first AI phase. |
| `gemini-omni-1.2-flash`, `gemini-nano-banana-3`, `genie-4` | Not supported on Free |

Secondary write-ups from 10–13 Dec 2026 say Gemini 4 Hydrogen, 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite, and 3.1 Flash-Lite have a free cap, and Gemini 4 Neon, Carbon, and Argon are paid only. That is not a substitute for the AI Studio screen. Implementation must pick a model that AI Studio marks Free, prefer a Flash-Lite if it has the larger daily cap, and refuse Carbon, Argon, Neon, Omni, and image models.

Google’s own page says setting up billing is how a project leaves the free tier. This app will not do that.

## 1. Monorepo

Keep the new work under `device-voice/platform` so the current Voice app is untouched.

```
device-voice/
  src/                         existing Windows assistant
  android/                     existing phone APK
  platform/
    apps/desktop/              Electron + React
    apps/mobile/               React Native
    apps/backend/              NestJS
    packages/shared-types/     messages, actions, settings
    packages/shared-utils/     theme tokens and small helpers
    services/whisper/          local whisper.cpp, not shipped inside the phone
    services/piper/            local Piper voices
    services/wakeword/         openWakeWord on Windows only
```

npm workspaces are enough. pnpm is optional and was not installed.

## 2. Who owns what

| Package | Owns | Must not own |
| --- | --- | --- |
| Backend | Accounts, Gemini calls, memory, reminders, rate-limit guard | Window clicks, dialer, WhatsApp on the device |
| Desktop | Mic button, tray, orb, chat UI, Windows tool execution | The Gemini key |
| Mobile | Mic button, chat UI, Android and iOS intents | The Gemini key, a paid speech API |
| Shared types | The shape of a turn: text in, reply out, action name | OS-specific code |

The command parser stays separate from Gemini. A known sentence such as “open WhatsApp” or “call this number” runs as a tool and does not spend Gemini quota.

## 3. Database

Local PostgreSQL on this PC. Prisma is the only database client.

| Entity | Stores | Relates to |
| --- | --- | --- |
| User | name, email, password hash | one settings row, many devices |
| Device | platform: windows, android, or ios | one user |
| Conversation | title | many messages |
| Message | role, text, time | one conversation |
| Memory | a fact the user asked to keep | one user |
| Reminder | title, due time, done | one user |
| Setting | theme, chosen free Gemini model name | one user |

The Gemini key is not a row in this database.

## 4. API

All of these are on `127.0.0.1` during development. Clients authenticate with a session token, not the Gemini key.

| Call | Purpose |
| --- | --- |
| `POST /auth/register` and `POST /auth/login` | Local account |
| `GET /users/me` | Profile |
| `POST /ai/turn` | Text in. Parser first, Gemini only if no local tool matches |
| `GET /ai/history` | Saved messages |
| `POST /memory` and `GET /memory` | Personal notes |
| `POST /reminders` and `GET /reminders` | Reminders |
| `GET /settings` and `PUT /settings` | Theme and the free model name |
| `GET /health` | Process up and database reachable |

No WebRTC service. Live Gemini audio stays unused until AI Studio shows a free request cap that is safe, and until billing is still off.

Desktop flow: button or wake word, whisper.cpp on the PC, text to `POST /ai/turn`, tool runs on Windows if needed, Piper speaks the reply.

Phone flow: mic button, the phone’s own speech recognizer, text to the PC backend on the same Wi-Fi, tool runs on the phone. Piper and whisper stay on the PC so the phone app does not download a huge model in the first voice phase.

## 5. Voice pipeline

1. Wake word on Windows only, or the microphone button on every platform.
2. Speech to text. PC: whisper.cpp. Phone: the free recognizer already in the OS.
3. Local parser. If it matches, run the tool and skip Gemini.
4. Otherwise one `generateContent` call to a Free-tier model, with a short system prompt and the user’s text. Tools are described to the model, but the backend checks the tool name against an allowlist before anything runs.
5. Text to speech. PC: Piper. Phone: the OS voice.
6. Save the user line and the reply in PostgreSQL.

If the free quota is exhausted, step 4 returns a plain sentence and does not call another model.

## 6. Platform limits

| OS | Allowed | Not allowed |
| --- | --- | --- |
| Windows | whisper.cpp, Piper, openWakeWord, allowlisted apps, dial, WhatsApp window search | A general shell, typing into password fields |
| Android | Mic button, open apps, dialer, WhatsApp by a contact number | Reliable always-on wake word without a foreground service and a visible notice. openWakeWord is not the default here. |
| iOS | Mic button, share sheet, `tel:` links, WhatsApp URL if the app is installed | Siri-style always-on mic. A side app cannot own the wake word the way Siri does. |

## 7. Risks and free alternatives

| Risk | Free handling |
| --- | --- |
| Gemini daily cap is small and is shown per project in AI Studio | Local tools run first. One short Gemini call only for unmatched chat. |
| A model name might be paid | Allowlist only models marked Free in AI Studio that day. Block Carbon, Argon, Neon, Omni, and image models. |
| Adding a card would leave the free tier | No billing setup anywhere in the app. |
| Hosted Postgres costs money | PostgreSQL on this PC only. |
| whisper.cpp and Piper need model files and CPU | Run them on the PC. Phones use the OS speech engines. |
| openWakeWord does not give iOS a system wake word | Mic button on iOS and Android. Wake word on Windows. |
| The unfinished `platform` tree used SQLite | The approved plan uses local PostgreSQL. The old file is not the database. |

## 8. Roadmap

Do not start the next phase until this document is approved.

| Phase | Work | Done |
| --- | --- | --- |
| 0 | This plan | Waiting for approval |
| 1 | Finish the monorepo shell: desktop window, mobile screens, backend boots, local PostgreSQL connects, shared packages resolve. Mock data. No Gemini yet. | Not started as an approved build. A partial shell exists and was stopped. |
| 2 | Move the current Windows and Android commands behind the same turn API, still without Gemini. | Not started |
| 3 | Gemini Free tier for unmatched text only. Key in backend `.env`. Quota message on limit. | Not started |
| 4 | whisper.cpp and Piper on the PC | Not started |
| 5 | openWakeWord on Windows. Phones keep the mic button. | Not started |
| 6 | iOS app with text, mic button, and the same free limits. No wake word. | Not started |

## Approval needed

Approve this plan, or name what to change, before any application code is written.
