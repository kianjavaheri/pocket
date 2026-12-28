# Pocket

The app was called Pocket until December 2026. Hidden names still say `pocket` on purpose (bundle IDs, saved-data
keys, the Worker, D1 and R2 names): changing them would sign everyone out and lose songs kept only on a device.

Drop a bounce on your computer, hear it on your phone. A personal audio locker for producers:
upload exports from anywhere, stream or keep them offline on every device, with versions,
tags, timestamped notes and share links.

**UI by platform.** iPhone: floating Liquid Glass tab bar (Library, Profile, detached “+” import)
built on expo-router's headless tabs + expo-glass-effect, the live bar above it; a song
opens as a sheet with two views: **Listen** (cover and controls on black, what the live bar opens) and **Review**
(called `details` in the code; the track page: versions, notes, stems). Phone browsers get the same two, with a small sidebar and a live bar of their own
(`isPhoneBrowser` in `lib/device.web.ts`). Desktop/web: collapsible sidebar track list, tabbed workspace (one track per
tab), transport + volume bar along the bottom, context menus on right-click.
Shortcuts: Space play/pause, ⌘F search, ⌘O import, ⌘T new tab, ⌘⇧[ / ⌘⇧] or ⌃Tab switch tabs,
⌘\ toggle sidebar, ⌘, settings, ⌘+ / ⌘− / ⌘0 zoom (desktop app), ⌘←/→ previous/next.
Double-click a track to play it, ⌘-click or middle-click for a new tab. Column headers sort up, then down, then not at all.

**Listen and Review.** In the app both live in one sheet (`SongPages.tsx`) under a bar that never moves. Switching is one movement
from 0 to 1: the cover travels between its two places (`SongFlight.tsx`) while the rest fades over. In a phone's browser Review
is a page of its own.

**Live bar, devices, navigation.** The phone's live bar (`LiveBar.tsx`) is a flat black card, the same in the app and in
phone browsers. Its devices button (`Devices.tsx`, `stores/connect.ts`) lists the account's other open Pockets and moves the
music between them. Devices never talk directly: `LiveHub` (`api/src/live.ts`) passes messages along within one account, in the
shapes in `shared/devices.ts`. While another device plays, `stores/player.ts` holds a copy of its state and forwards the
controls. Songs kept on one device can't be moved. On the iPhone the same list opens the system's Bluetooth and AirPlay menu.
Settings > Look and feel > "New navigation bar" swaps the glass tab bar for a plain one (`NavBar.tsx`, iPhone app only).

Routes live in `app/src/app/(app)/`: `_layout.tsx` (iPhone stack) vs `_layout.web.tsx`
(desktop shell); `(tabs)/_layout.tsx` (glass tab bar) vs `(tabs)/_layout.web.tsx` (plain slot).

(The API still has `/api/packs` routes and tables from the first version; the apps no longer use them.)

Live: https://pocket.kianjavaheri911.workers.dev (web app + API on one Worker)

## Layout

```
api/      Cloudflare Worker (Hono) — REST API, media streaming, share pages; also serves the web app
  migrations/   D1 schema
  scripts/      smoke.mjs (end-to-end API test)
app/      Expo (React Native) app — iOS + web from one codebase
  src/app/      screens (expo-router)
  src/stores/   zustand stores: auth, library, downloads (offline), uploads, player, ui
  src/lib/      API client, platform-specific upload/offline helpers (*.web.ts = browser variant)
shared/   Dependency-free TS shared by api/ and app/: wire types, design tokens, title→version matching
```

## How it works

- **Storage**: audio + covers in R2 (`pocket-audio`), metadata in D1 (`pocket-db`). Every upload
  gets a fresh immutable R2 key, so media responses are cached aggressively.
- **Uploads**: R2 multipart through the Worker binding in 16 MiB parts (3 in parallel, retried),
  so multi-GB WAVs work and no S3 keys are needed. Web/desktop decode the file locally for the
  duration + a 200-point waveform.
- **Versions**: an upload whose title normalizes to an existing track's (`Song v2.wav`,
  `song (1).wav`) becomes the next version. Switching versions on the track screen keeps the
  playhead for A/B comparisons.
- **Streaming**: signed, expiring URLs (`/api/media/...?exp&sig`) with HTTP Range support.
- **Offline (iOS)**: every track auto-downloads to the device unless set to “Keep in cloud
  only” (per track, per device). Playback prefers the local file.
- **Auth**: email/password (PBKDF2) and Sign in with Apple; opaque bearer session tokens
  (hashed in D1, 180-day sliding expiry).
- **Passwords**: changing one takes the current password, or signing in with Apple again (iPhone).
  It signs out every other device. Forgotten ones use an emailed code (see “Password emails”).
- **Editor (beta, computer only)**: `/editor`, in the sidebar. Songs and videos become clips on one track, modelled
  on FL Studio's playlist. `shared/edit.ts` holds every clip operation and writes the result (files of the same kind
  are copied byte for byte; mixed ones become 24-bit at the highest rate). `app/src/components/editor/` is the page:
  `store.ts` (project and undo), `transport.ts` (playback), `timeline.ts` (canvas), `Export.tsx` (the Export button
  and its panel, ⌘E), `exporting.ts` (an export's progress), `save.ts` (makes the files), `projects.ts` (projects save themselves
  in the browser's IndexedDB `pocket-editor`, with a copy of every file in them; nothing is uploaded). `shared/mp4.ts` finds
  the sound in MP4/MOV without reading the picture; other formats are decoded first (`app/src/lib/wavFiles.web.ts`).
  `wavFiles.ts` and `AudioConverter.swift` do that on the iPhone, for the editor it doesn't have yet.
  Phone browsers get a page saying it's on the computer (`editor/OnComputer.tsx`).
- **Tempo**: measured on the device that uploads (`audioFeatures.ts`, `AudioAnalyzer.swift`). 200 and up is halved, except
  a song that sits steadily on 100.5, 101.5 … 110.5, which is doubled to a whole number (105.5 is 211). `measuredBpm` in
  `shared/bars.ts` does the halving for older app builds. A typed tempo or one from the file is never touched.
- **Producers**: `tracks.producer`, apart from the artist; several names separated by commas (`producersOf` in
  `shared/types.ts`). Shown as a pill in the song list, picked from a song's menu, filtered with the Producer button.
  On phones it's only shown in the song itself. Changing your display name changes it on your songs (`api/src/lib/producers.ts`;
  `stores/ownName.ts` for songs kept on one device; migration 0015 did it for names changed before that).
- **Song notes**: text and bullet points are two separate things (`notesText`, `notesBullets`); `notesStyle` is which
  one shows. The old `notes` field is still sent and accepted for app builds from before the split.
- **Share links**: `/s/<token>` is a standalone player page; links can be revoked.

## Develop

```sh
# API (http://localhost:8788)
cd api
cf d1 migrations apply 71fe079c-8020-4bf8-b58d-569288f3c0f5 --local
cf dev --port 8788
node scripts/smoke.mjs                 # 48 end-to-end checks
node scripts/smoke-trash.mjs http://localhost:8788          # Recently deleted (local server only)
node scripts/smoke-devices.mjs http://localhost:8788        # devices list and moving music (local server only)
node scripts/smoke-bars.mjs http://localhost:8788           # bars and sections
node scripts/smoke-passwords.mjs http://localhost:8788       # changing and resetting a password (local server only)
node ../app/test/editing.mjs          # trim, chop, sound from videos (needs ffmpeg)
sh ../app/modules/pocket-analysis/test/run.sh     # the iPhone's converter, run on the Mac
node ../app/test/outbox.mjs           # offline edits
node ../app/test/local-trash.mjs      # Recently deleted, device-only songs
node ../app/test/phone-start.mjs      # every iPhone screen loads (no browser-only code on start)
node ../app/test/connect.mjs          # playing on another device, and controlling it from here
node ../app/test/own-name.mjs         # songs on this device follow a changed name
node ../app/test/web-audio.mjs        # desktop playback after sitting idle or asleep
node ../app/test/export-folder.mjs    # the desktop export folder: uploads, moves, copies, deletes, collections
(cd ../desktop/src-tauri && cargo test --lib)   # moving and deleting files on disk
node ../app/test/bars.mjs             # tempo and markers from WAVs, bar counting (add a .wav path to see what one says)
node ../app/test/resume.mjs           # opens where you left off
node ../app/modules/pocket-uploads/test/run.mjs   # iPhone background uploads, run on the Mac against :8788

# App — web against local API
cd app
EXPO_PUBLIC_API_URL=http://localhost:8788 npx expo start --web
```

`api/.dev.vars` holds the local `MEDIA_SECRET` (gitignored).

## Deploy

```sh
cd app && npm run build:web        # exports app/dist (served as Worker static assets)
cd ../api && cf deploy             # API + web app
cf d1 migrations apply 71fe079c-8020-4bf8-b58d-569288f3c0f5   # when migrations change: run this BEFORE cf deploy
```

### Password emails

Off until Pocket has a domain: “Forgot password?” says so, and everything else works. To turn it on,
add a domain to Cloudflare, enable Email Sending for it, then add these to `env` in
`api/cloudflare.config.ts` and deploy:

```ts
EMAIL: bindings.sendEmail(),
EMAIL_FROM: bindings.text("pocket@your-domain"),
```

## iOS (Xcode)

```sh
cd app
npm run ios          # opens Xcode + starts Metro; regenerates ios/ only if native config changed
npm run ios:clean    # force-regenerate ios/ (prebuild + pod install)
```

In Xcode pick your iPhone and hit Run (⌘R). Debug builds load JS from Metro (phone + Mac on the
same Wi‑Fi), so after the first install **JS changes need no rebuild** — save and the app
fast-refreshes. Only native changes (app.json, adding a native module) need a rebuild, and
`npm run ios` detects those itself (it hashes app.json + dependency versions into
`ios/.pocket-native-hash`). Regenerating `ios/` rewrites the Xcode project and forces a slow full
build, which is why it's skipped otherwise. Don't run two Xcode builds of the same project at
once (that's the "database is locked / not attached" error). For a build that works away from
your Mac, set *Product → Scheme → Edit Scheme → Run → Build Configuration* to **Release**.

`ios/` is generated (gitignored) — change native settings in `app/app.json`. Signing uses team
`78842M9R35`, bundle ID `com.kianjavaheri.pocket`.

## Desktop (macOS / Windows)

Tauri shell around the web build (overlay title bar — no visible title bar, traffic lights sit in
the sidebar), plus an **export-folder watcher**: sidebar → “Watch export folder…” (or Profile →
Export folder) → pick FL Studio's render folder; new/re-rendered audio uploads automatically, also from
the folders inside it.

**Files** (sidebar, desktop app only) shows that folder as it is on disk. Moving, renaming and deleting there
does it to the real files (`desktop/src-tauri/src/files.rs`, nothing outside the folder, never over another
file). Which song a file belongs to is kept per computer and account:

- The same name in the same folder is a new version. The same name in another folder is a song of its own, and
  Pocket asks in a corner whether it's a version; the answer is remembered for that file.
- Moved, renamed or copied files keep their song, wherever that was done.
- Files deleted outside Pocket: it asks whether to keep their songs.
- Filters by file type, and by songs in or not in Pocket (folders holding a match unfold meanwhile). Double-click plays a song.
- Right-click a folder → **Turn into a collection**, which can keep adding the folder's new songs.

The rules are in `app/src/lib/exportFiles.ts`, the watching in `exportWatcher.web.ts`, the page in `app/src/components/files/`.

```sh
cd desktop
npm run dev          # starts Expo web + opens the desktop window
npm run build        # builds app/dist then bundles Pocket.app / .dmg (on Windows: .msi/.exe)
```

Settings → General (desktop app) has **Open Pocket when you log in** and **Keep running when the window is closed**, both off
to start with. With the second on, closing the window hides it: back via the Dock (Mac) or the icon by the clock (Windows).

Windows installers must be built on Windows (or CI) — `npm run build` there produces them.
