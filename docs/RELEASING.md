# Releasing Voice

The site's download buttons never link to a file directly. They go to `/download/windows`, `/download/android` and `/download/checksums`, and `landing/vercel.json` redirects those to the newest GitHub release:

```
/download/windows    -> releases/latest/download/Voice-windows-x64-setup.exe
/download/android    -> releases/latest/download/Voice-android.apk
/download/checksums  -> releases/latest/download/SHA256SUMS.txt
```

Every release must include the files under those fixed names, next to the versioned copies. Without them the buttons return 404. To host the files somewhere else, change only the redirects in `landing/vercel.json`. `landing/server.cjs` reads the same redirects for the local preview.

## Build the files

1. Set the new version in `platform/apps/desktop/package.json`.
2. If the phone app changed, build a new APK from `android/` (see the README) and copy it to `Voice.apk` in the repo root.
3. From `platform/apps/desktop`:

   ```bat
   npm run release
   ```

   This builds the UI, compiles the backend, stages it with its runtime packages and the PostgreSQL binaries (`packaging/stage-backend.cjs`), builds the NSIS installer, and writes everything to `release/v<version>/` at the repo root with `SHA256SUMS.txt`. `release/` is gitignored.

   `npm run release -- --skip-build` only collects files that are already built.

## Check the build

From `platform/apps/desktop`, with nothing listening on port 3040:

```bat
set VOICE_E2E=1
release\<version>\win-unpacked\Voice.exe
```

It starts the bundled service, signs in, asks the time, reads reminders and history, then quits and prints a `WINDOW_E2E` line. The service log is `%APPDATA%\@voice\desktop\service\service.log`.

## Publish

Write the notes in `docs/releases/v<version>.md`, then create the release on the voiceaiassistant repo (it must be public, so the site's download buttons work):

```bat
gh release create v<version> release\v<version>\* --repo Mrehankamboh/voiceaiassistant --title "Voice <version>" --notes-file docs\releases\v<version>.md
```

The newest release that isn't a draft or a prerelease is the one `releases/latest` points to.

## How the installed app runs its service

`electron/local-server.cjs` looks for `resources/backend/run.cjs`. When it exists, it starts that file with Voice's own Electron binary (`ELECTRON_RUN_AS_NODE=1`). `packaging/backend-run.cjs` then:

- keeps its data in `%APPDATA%\@voice\desktop\service`: the database, `session-secret`, `db-password`, `service.log`, and an optional `.env`
- starts PostgreSQL on `127.0.0.1:54329` and applies any new migrations from `prisma/migrations`
- creates the local account the window signs in to
- starts the API on `127.0.0.1:3040`

On quit the app asks the service to stop, and the service shuts PostgreSQL down with `pg_ctl`. If a crash left the database running, the next start stops it first.
