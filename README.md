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
(`isPhoneBrowser` in `lib/device.web.ts`). Desktop/web: collapsible sidebar, songs and people in tabs, transport + volume bar along the bottom, context menus on right-click.
Shortcuts: Space play/pause, ⌘K find or do anything, ⌘F search the list, ⌘O import, ⌘L library, ⇧⌘L Listen, ⌘R recently played, ⌘E editor, ⇧⌘T to-do, ⇧⌘F files, ⌘T new tab, ⌘W close tab (or the group you clicked),
⌘1–8 that tab, ⌘9 the last one, ⌘⇧[ / ⌘⇧] or ⌃Tab switch tabs,
⌘\ toggle sidebar, ⌘, settings, ⌘+ / ⌘− / ⌘0 zoom (desktop app), ⌘←/→ previous/next.
Double-click a track to play it, ⌘-click or middle-click for a new tab behind this one. For the song under the pointer (else the picked
one): Enter opens it, ⌘Enter opens it in a tab behind this one, ⇧Enter plays it (`desktop/pointed.ts`); its right-click menu shows them. ↑ and ↓ pick the song above or below, and
Enter is then for that one until the mouse moves. S starts and ends selecting several. On a song's page X goes from A to B and back (also on an A/B link). Column headers sort up, then down, then not at all.

**Listen and Review.** In the app both live in one sheet (`SongPages.tsx`) under a bar that never moves. Switching is one movement
from 0 to 1: the cover travels between its two places (`SongFlight.tsx`) while the rest fades over. In a phone's browser Review
is a page of its own. On a computer a song's page is always Review. Listen (⇧⌘L) is a button in the live bar: it lays a black screen over
the page (`desktop/Listening.tsx`), puts the live bar away and has all its controls itself. Escape, the X (there while the mouse
moves), or going to another page or tab leaves it. Listen is black, Review isn't.

**Finding things.** ⌘K, or the magnifier in the sidebar, opens one search bar over everything (`desktop/Palette.tsx`): songs, stems,
collections, tags, statuses, pages and commands. Enter opens, ⌘Enter opens a song or person in a tab behind this one, ⇧Enter plays. ⌘T and the + in the
tab bar open the same bar with only songs and people. Songs are also found by the file names of all their versions (`Track.files`). Phone browsers have the library's own search instead. A status has its own icon (`StatusIcon.tsx`), a tag a dot.

**Tabs are songs and people.** A person (`/person/…`) has a tab because nothing on the left leads there; their list filters by Role (produced, vocals) and
can put either first (`personal` in `desktop/TrackTable.tsx`). The library, To-do, Files, the editor, statuses, tags and collections have no tab: they share one place next to the tabs
(`place` in `desktop/tabs.ts`, `active: PLACE`), with its own Back and Forward. A song always has one tab; opening it again goes there. Closing
a tab that was just opened, or Back at its start, returns to where it was opened from (`from`). A pinned tab is first in the row, only its cover and a
pin, stays after a restart, and needs ⌘W twice (`desktop/PinnedHint.tsx`). Sessions from before are converted by `restoreTabs`.

**Automatic status.** `autoStatus` in `shared/types.ts`: by length (under 1:15 an idea, under 1:45 WIP, longer Refining) or by the number of versions
(2 WIP, 4 Refining), whichever is further. A status picked by hand stays. A song can also have none (`tracks.no_status`, migration 0025); apps from before that, which
don't send `x-pocket-knows: no-status`, see an ordinary status there. Migration 0017 did it once for the songs there were.

**Versions and stems.** A version can get a short name (instead of "v6", 12 letters at most) and a name (instead of its file's):
`label` and `name`, migration 0016. `filename` never changes, because new exports are matched by it. On a song's page in a browser or on a computer a
stem plays in the song's own waveform, at the same spot; the player swaps a song, its versions and its stems in place
(`playVersion`), so the queue stays. Notes written meanwhile are the song's.
A note at a moment belongs to one version: another version doesn't show it, deleting the version takes it along and restoring brings it back. The
To-do page keeps the open ones of older versions, says which ("On v5") and plays that one. General notes are the song's. The iPhone's sheet moves on to the stem instead.

**Live bar, devices, navigation.** The phone's live bar (`LiveBar.tsx`) is a flat black card, the same in the app and in
phone browsers. A swipe sideways on it, or on the cover in Listen, goes to the next song or the one before (`skipping.tsx`). Its devices button (`Devices.tsx`, `stores/connect.ts`) lists the account's other open Pockets and moves the
music between them. Devices never talk directly: `LiveHub` (`api/src/live.ts`) passes messages along within one account, in the
shapes in `shared/devices.ts`. While another device plays, `stores/player.ts` holds a copy of its state and forwards the
controls. Songs kept on one device can't be moved. On the iPhone the same list opens the system's Bluetooth and AirPlay menu.
Settings > Look and feel > "New navigation bar" swaps the glass tab bar for a plain one (`NavBar.tsx`, iPhone app only).

**Queue.** `stores/queue.ts` keeps the songs in the order they play, shuffled or not: what's behind the one that's on comes next.
Songs added by hand wait right behind it, ahead of the rest of the list, also when shuffle changes or another list starts. On a computer it's a
panel on the right that pushes the page aside (`desktop/QueuePanel.tsx`; in a narrow window it lies on top), on a phone a sheet
(`QueueSheet.tsx`, from Listen). A swipe to the right on a song adds it (`SwipeToQueue.tsx`). It works on whichever device is playing.

**Seek lines.** `glide.ts` moves the playhead on every screen that has one. In the browser and on the computer it goes by the sound's own
clock, smoothed (`lib/playClock.ts`), so it starts and stops with the sound. On the iPhone the player reports where it is five times a
second, and the line goes on evenly in between. A song that's just starting is waited for, and small differences are made up on the way instead of jumping back.
Before a new `withTiming` to the end, the running one is cancelled: with the same target Reanimated keeps the old start time and only
shortens the duration, and the line arrives early. The played part of the waveform is a clipped window over the bars (`Waveform.tsx`), so it fills through each bar.

**The waveform up close.** On a song's page the waveform zooms (`SongWave.tsx`, `waveView.ts`): the button, a pinch, or ⌘ and the wheel.
On phones (app, browser and share page) there are three buttons instead: out, the level (a tap shows the whole song), in.
A slim bar below moves the part that shows, and the view follows the song. The finer bars come from the sound itself (`lib/detail.ts`).

While zoomed in, Follow keeps the playhead in view. Loop ends snap to bars when those show; Alt while dragging doesn't snap. Markers (the flag) have names.

**Where bar 1 starts.** "Add bars", and the ↔ button beside Bars, put an amber line on the waveform (`barOne.ts`, `BarOneStrip.tsx`): drag it, move it by
milliseconds, put it at the playhead or where the sound starts (`soundStart` in `shared/bars.ts`).

**Flares.** What's special about a version, as an icon by its number instead of in its name ("v4" with a microphone, not "v4 w/ vocals").
`VERSION_FLARES` in `shared/types.ts` has the list (only Vocals so far), `track_versions.flares` keeps them (JSON, migration 0029), and
`components/flares.tsx` shows them. To add one: a line in that list and its icon and name pattern in `flares.tsx`. They're in a version's menu and in its rename
window. Where there's only text (the share page, the player) it says "with vocals". Adding one takes the word out of the version's name, with a way back.

**The sidebar.** Status, Tags and Collections fold up with a click on their name (`folded` in `desktop/tabs.ts`, kept per device). The narrow sidebar
(`SidebarRail.tsx`) leaves those out, and only has search, the library, to-do, comments while there are new ones, and the editor; ⌘K finds the rest. The tab bar has the
sidebar's color, so the two are one frame around the page. The sidebar's button (`SidebarButton` in `TabBar.tsx`) is over both and never moves: next to the
window's own buttons on a Mac, else above the narrow sidebar.

**To-do and Comments.** Both pages go song by song: a strip with the cover, a play button and the waveform, marked where each to-do or comment is
(`components/SongStrip.tsx`), with the list under it. Playing one from there stays on the page (`hearAt` in `noteJump.ts`). Comments can be answered in place
or turned into a to-do; `/api/notes/comments` also sends the full threads (`threads`) for this.

**Collection covers.** A collection shows its songs' covers until it gets a picture of its own (`packs.cover_key`, `PUT` and `DELETE /api/packs/:id/cover`): click
the cover on its page, or Cover in its menu. Its share link shows it too. Covers that change with a click are `components/coverEdit.tsx`, for songs as well.

**Favorites.** The star on a song sets `tracks.favorite_at` (migration 0028; the time, so the newest star is first). The Favorites collection
isn't stored: the app makes it from the starred songs (`components/favorites.tsx`), so it can't be renamed, shared or deleted. An older
server drops the field, so deploy that first. Stems have no star.

**Errors in animations.** `index.js` loads `lib/uiGuard.ts` before anything else. On the iPhone an error inside an animation frame closes
the app; the guard catches it and writes it to `pocket.uiErrors` in the app's storage (the last 40, only on that phone). Test: `app/test/ui-guard.mjs`.

**A/B.** The two slots hold any version or stem; clicking one switches to it at the same beat, the arrows swap them. "Match volume" says which side was turned down.

**Sharing.** The link's page is `api/src/sharePage.ts` with `api/src/share/`. A link can also be an A/B test of two versions (`shares.ab_a`, `ab_b`; a link of
its own). The menu (`components/ShareSheet.tsx`) has a small live version of that page on top (`SharePreview.tsx`), a tile for each thing the
link can have (lit when it does; Password and the end date open a row under the tiles), and the link with "Copy"; the A/B tab has fields to pick what goes in A and B. "My notes" (off by default) also shows what other listeners wrote and open to-dos. Comments can be answered from both sides
(`notes.parent_id`, `components/replies.tsx`).

**The share page.** It credits the producers and artist from the song's info; whoever made the link is only named at the top as
"Shared by", with the day the link was made and how long it still works. It has the app's Bars switch (off: everything in
minutes), the bar in the time, zoom (button, pinch, Ctrl or ⌘ and scroll; close up it measures the audio itself, for songs
under 15 minutes) and a volume slider, which iPhones hide because a page can't set the volume there. "Show version number" in
the share menu (`shares.show_version`) puts "v2" beside the title. Visitors write timestamped comments (the box is right under the waveform) and general notes
(`notes.general`, migration 0026); in the app the general ones are under the song's own General notes, whatever version is on.

The share page also loops a part (from bar to bar; Alt: anywhere) and repeats the song. An audio element can't loop without a gap, so for that
the song is decoded and goes on from memory (`deck` in `page.js`; not for songs over 15 minutes, or 7 on a phone: those loop with a small
gap). While zoomed in, Follow keeps the playhead in the middle. Tips: `data-tip`, with a key after two spaces.

**Storage.** Every account can store 1 GB (`STORAGE_BYTES` in `api/src/lib/limits.ts`). For one account it can be something else:
`users.storage_limit`, in bytes, or -1 for no limit. Everything counts: versions, stems, covers, project files, Recently deleted and uploads
on their way (`GET /api/me/storage` says how much). An upload that stopped halfway makes room when the same file is sent again, or after a week.

**Save to a folder.** For a song without a file on this computer, its page has "Save to (folder)" (`saveToFolder.tsx`): the folder chosen with the small
button beside it, else the first watched one (`targetOf` in `lib/folderSongs.web.ts`). It can be any folder; files outside the watched ones are remembered per song.

**Collections picker.** `collectionMenu` in `collections.tsx`: opens beside a song's menu, stays open, and takes songs out as well as in.

**Faster and slower.** `shared/speed.ts` has the numbers, the words and the sound: 0.5× to 2×, like a tape or with the pitch kept (`stretch`, which
lays short pieces closer together or further apart; `resample` for a tape in a file). On a song (`components/Speed.tsx`, `sped` in `stores/player.ts`) it only
changes what you hear, and ends with that song; the time shown is always the song's own.
A tempo that's typed in gives the exact speed for it (`speedFor`). The computer plays a worked out copy when the pitch stays
(`engine.web.ts`), the iPhone uses Apple's units (`PlaybackEngine.swift`), and a share page lets the audio element do it until a part is looped. In the editor
a clip has `speed` and `keepPitch`, and exports with them (`editor/sped.ts`, `ios/EditSpeed.swift` on the iPhone). The share page gets `shared/speed.ts` through
`import … from "x.ts?page"` (`api/pageScript.ts`).

**Lists and covers.** The library, collections and the other song lists show as rows or as covers:
`useListLook` in `lib/libraryView.ts` remembers it for each list on this device. `desktop/Lines.tsx` draws only the lines in view. What all songs of a
collection have in common (the producer, a tag) is said once on top (`inCommon`).

**What's under the title on a phone.** `SongFacts.tsx` keeps it to one line of credits and one with status, version, BPM and key. Comparing (the A/B slots,
swap, Match volume) unfolds from the A/B button and stays the way it was left on this device. The dates are in the info panel. The computer page has its own layout.

**Editor exports.** `editor/kinds.ts` lists the file types: WAV (as the original, 24-bit, 16-bit), FLAC and MP3 on a computer; WAV, FLAC and M4A on the iPhone.

**Trim silence.** The scissors on a song's page cut the silence off both ends (`trimSilence.ts`, `trimming.ts`). It's saved as a new version, the
original stays, and the notes move along. Undo takes the version away again.

**Stems per version.** The stems on a song's page are the ones that go with the version that's on: of each the newest file made for it or for an
older one, which then says which ("v5"). `shared/stemVersions.ts` decides: what the owner said (`track_versions.made_for`, migration 0019; right-click a
stem, Made for), else a version in the file's name, else the newest version there was when the file came in. Add stem files any audio under the song for
the version that's open (`stemOf` and `madeFor` in an upload); `components/songStems.ts` has the app's side.

**Credits.** `tracks.vocalist` (several names separated by commas) and `tracks.samples` (free text), migration 0018. Shown on the song's page only
(`Credits.tsx`), not in the library's columns; search finds the vocalist.

**Long titles.** In Listen a title or line that doesn't fit slides back and forth (`Marquee.tsx`), and stands still with Reduce Motion on.

**Selecting songs.** Rows look up for themselves whether they're ticked (`SelectionContext` in `SelectMode.tsx`), so starting to select
doesn't draw the whole list again. The circles are there at once; only the bar with the actions moves.

**Putting things away.** ⌘B or ⌘\ (Ctrl on Windows) folds the sidebar into a slim rail of icons (`desktop/SidebarRail.tsx`), in the
editor too (duplicating is ⌘D there). F11 makes the window fill the screen on Windows. ⇧⌘B hides the tab bar; pointing at the middle of the top edge brings out a
handle to get it back (`desktop/TabsHandle.tsx`). The closed queue is a strip as wide as that rail but in the page's own color, with an arrow
that opens it (`desktop/QueueSide.tsx`); pointing at it lets the queue look out a little, over the page. A small window has no strip,
only the button in the live bar. ⌥⌘B (Ctrl+Alt+B) opens and closes the queue too, and its inner edge can be dragged like the sidebar's.

**A song's page on a computer.** The top has the color of the cover (`desktop/coverColor.ts`: the letter's color, or the main one of the
picture); it's softly gone before the waveform. Under it are two columns (`SongGrid` in
`track/[id].tsx`): the notes at a moment with the general ones below them, and beside those the versions and the stems. The versions
are rows straight on the page, the one that's on lit (`VersionCard.tsx`, the same on every device): five, and the rest behind "Show all". The stems are buttons, until "Details" makes them a list.
A phone's browser and the app have their own layout. There the color is a soft fade that ends before the waveform (`CoverFade.tsx`); the app reads a cover's color from its blurhash (`lib/mainColor.ts`).

**Play keys on the keyboard.** Computers only hand them to something that plays an audio element, and Web Audio isn't one. So
`engine.web.ts` lets a silent element play along. The desktop app also takes the keys when it comes to the front with a song on.
When a Mac wakes up, its web view presses play by itself; `restKeys` and `stopped` in there keep the music paused then.

**Tooltips.** Every button on the computer has one, except tags and collections. `Touchable` and `IconButton` show their label;
`hint` says something else, and an empty `hint` shows none. The longer texts are in `desktop/hints.ts`.

**What a tab remembers.** Each tab, and the place next to them, keeps the scroll, sorting and filters of its lists and main pages (`desktop/place.ts`); song pages
and the editor start at the top. Clicking a tag in a song list shows only the songs with that tag, clicking again shows all.

**The editor and the music.** Opening the editor doesn't stop what's playing: the music and its bar go away with the first real
press on the project (`useQuietPlayer`, `startWorking` in `editor/common.tsx`). With a project open, Space only ever plays the project.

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
landing/  The page visitors see at / (plain HTML, CSS and JS, with its videos); all of it is published
clips/    Scripts that record those videos from the app with made-up songs (clips/README.md)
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
  playhead on the same beat of the same bar, also between tempos (`mapTime` in `shared/bars.ts`). A and B
  (`ABSwitch.tsx`) can each hold any version or stem of the song.
- **Streaming**: signed, expiring URLs (`/api/media/...?exp&sig`) with HTTP Range support.
- **Offline (iOS)**: every track auto-downloads to the device unless set to “Keep in cloud
  only” (per track, per device). Playback prefers the local file.
- **Auth**: email/password (PBKDF2) and Sign in with Apple; opaque bearer session tokens
  (hashed in D1, 180-day sliding expiry).
- **Passwords**: changing one takes the current password, or signing in with Apple again (iPhone).
  It signs out every other device. Forgotten ones use an emailed code (see “Password emails”).
- **Editor (beta)**: `/editor`. Songs and videos become clips, on up to eight layers that play together (drag a clip down, or ↑ and ↓). "No gaps" is for the
  first layer; the others lie on top of it wherever they're put. What's exported is the plain sum: nothing is turned down, and if that's
  louder than a file can hold it says so first (`exporting.ts`). `shared/edit.ts` holds every clip operation and
  writes the result (files of the same kind are copied byte for byte; mixed ones become 24-bit at the highest rate). There are two
  screens on top of it, both in `app/src/components/editor/`:
  - **Computer** (`Editor.tsx`, `timeline.ts`, `Export.tsx`): modelled on FL Studio's playlist, for a mouse and a keyboard.
  - **Touch** (`touch/`): the iPhone app, and phones and tablets in a browser. The clips slide under a fixed line, and the clip under
    the line is the one the buttons work on (split, volume, fade, duplicate, delete, loop, a grip at each end to trim); the list below
    reorders them. `editor.web.tsx` picks by what the device is used with (`isTouchBrowser`), not by the window's size.
  - Shared: `store.ts` (project and undo), `exporting.ts`, `save.ts`, `projects.ts` (projects save themselves on the device, with a copy
    of every file in them), `projectSync.ts` (the same projects on every device: `api/src/routes/projects.ts`, tables `projects` and
    `project_files`; songs from the library aren't stored twice, a project changed on two devices at once is kept as two, and one with a
    device-only song in it stays on that device). MP3s are made by `lib/mp3.ts` (LAME in JavaScript, computer and browsers only). What differs on the iPhone is in `*.native.ts`: `transport` (plays with
    `EditMixer.swift`, straight from the files on disk), `sources`, `make`, `projectFiles` (Documents/editor; a browser uses the IndexedDB
    `pocket-editor`) and `pickFiles`.
  - `shared/mp4.ts` finds the sound in MP4/MOV without reading the picture; other formats are decoded first
    (`app/src/lib/wavFiles.web.ts`, on the iPhone `wavFiles.ts` and `AudioConverter.swift`).
- **Tempo**: measured on the device that uploads (`audioFeatures.ts`, `AudioAnalyzer.swift`). 200 and up is halved, except
  a song that sits steadily on 100.5, 101.5 … 110.5, which is doubled to a whole number (105.5 is 211). `measuredBpm` in
  `shared/bars.ts` does the halving for older app builds. A typed tempo or one from the file is never touched.
- **Bar lines** on the waveform can be switched off (next to the loop button, kept per device in `pocket.showBars`): then times
  show instead of bars and loops don't snap. `app/src/lib/waveSlots.ts` places the waveform so that one starts on every bar line.
- **People**: producers, vocalists and artists are one pool of names (`peopleOf` in `shared/types.ts`, `components/producers.tsx`): whoever
  is picked for one can be picked for the other, capitals don't matter. The People filter, ⌘K and `/person/<name>` find everything someone is part of.
- **Producers**: `tracks.producer`, apart from the artist; several names separated by commas (`producersOf` in
  `shared/types.ts`). Shown as a pill in the song list (clicking it changes who).
  On phones it's only shown in the song itself. Changing your display name changes it on your songs (`api/src/lib/producers.ts`;
  `stores/ownName.ts` for songs kept on one device; migration 0015 did it for names changed before that).
- **Song notes**: text and bullet points are two separate things (`notesText`, `notesBullets`); `notesStyle` is which
  one shows. The bullet list is the same editor on the computer and the iPhone. A bullet point can be a to-do: it's then stored with
  `[ ] ` or `[x] ` in front (`readPoint`, `writePoint` in `shared/types.ts`) and shows on the To-do page too. The old `notes` field is still sent and accepted for app builds from before the split.
- **Share links**: `/s/<token>` is a standalone player page; links can be revoked.

## Develop

```sh
# API (http://localhost:8788)
cd api
cf d1 migrations apply 71fe079c-8020-4bf8-b58d-569288f3c0f5 --local
cf dev --port 8788
node scripts/smoke.mjs                 # 49 end-to-end checks (run these from api/)
node scripts/smoke-accounts.mjs http://localhost:8788       # limits on signing in and up, confirming an email, deleting an account
node scripts/smoke-device-songs.mjs http://localhost:8788   # device-only songs in collections
node scripts/smoke-comments.mjs http://localhost:8788       # word of comments on shared links
node scripts/smoke-projects.mjs http://localhost:8788       # the editor's projects on several devices
node scripts/smoke-trash.mjs http://localhost:8788          # Recently deleted (local server only)
node scripts/smoke-devices.mjs http://localhost:8788        # devices list and moving music (local server only)
node scripts/smoke-bars.mjs http://localhost:8788           # bars and sections
node scripts/smoke-passwords.mjs http://localhost:8788       # changing and resetting a password (local server only)
node ../app/test/edit.mjs             # the editor's clips and layers
node ../app/test/mp3.mjs              # MP3 export (needs ffmpeg)
node ../app/test/zip.mjs              # downloads as a zip
node ../app/test/cover-color.mjs      # the color of a cover, read on an iPhone
node ../app/test/backup.mjs           # backing up songs to a folder
node ../app/test/loudness.mjs         # matching loudness between versions
node ../app/test/folder-map.mjs       # the computer's folders on the phone
node ../app/test/editing.mjs          # trim, chop, sound from videos (needs ffmpeg)
sh ../app/modules/pocket-analysis/test/run.sh     # the iPhone's converter, run on the Mac
node ../app/modules/pocket-player/test/edit.mjs   # the iPhone editor's sound, run on the Mac (by itself: it plays much faster than real time)
node ../app/test/outbox.mjs           # offline edits
node ../app/test/local-trash.mjs      # Recently deleted, device-only songs
node ../app/test/phone-start.mjs      # every iPhone screen loads (no browser-only code on start)
node ../app/test/connect.mjs          # playing on another device, and controlling it from here
node ../app/test/own-name.mjs         # songs on this device follow a changed name
node ../app/test/speed.mjs            # faster and slower: pitch, length and timing
node ../app/test/web-audio.mjs        # desktop playback after sitting idle or asleep
node ../app/test/export-folder.mjs    # the desktop export folders: uploads, moves, copies, deletes, collections
node ../app/test/folder-songs.mjs     # songs from other devices saved into those folders
node ../app/test/links.mjs            # links in Samples
(cd ../desktop/src-tauri && cargo test --lib)   # moving and deleting files on disk
node ../app/test/bars.mjs             # tempo and markers from WAVs, bar counting (add a .wav path to see what one says)
node ../app/test/resume.mjs           # opens where you left off
node ../app/test/queue.mjs            # the queue: order, shuffle, repeat, adding, dragging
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

### The landing page

`/` shows `landing/index.html` to visitors and the app to anyone signed in on that browser. The Worker
decides by the cookie `pocket_app`, which only says "signed in here" and is set and cleared by the app
(`api/src/landing.ts`, `app/src/stores/auth.ts`). Every other address is unchanged. `/sign-in?new` opens on
Create account. `cf dev` and `cf deploy` copy `landing/` into `app/dist` themselves, so build the app first;
the Mac, Windows and iPhone apps don't include it.

In `landing/page.js` all of a clip is a button (`press`): a click pauses and plays it, and with a mouse a label says so in
place of the cursor. The phone beside the window comes to the front when it's clicked (`bring`). The mouse wheel scrolls
the page with some weight, the same way as on kianjavaheri.com.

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

Crackling: `SoundWatch.swift` counts sound that never reached the speaker and writes a line starting with `[Pocket sound]` to
the Xcode console, with whether a debugger was attached. Run from Xcode, the debugger itself can cause short gaps.

## Desktop (macOS / Windows)

Tauri shell around the web build (overlay title bar — no visible title bar, traffic lights sit in
the sidebar), plus an **export-folder watcher**: sidebar → “Watch export folder…” (or Profile →
Export folders) → pick FL Studio's render folder; new/re-rendered audio uploads automatically, also from
the folders inside it. There can be several; one that's unplugged doesn't stop the others.

**Songs from other devices** can go into a watched folder: a button on the song, its right-click menu, or by itself
(Settings → Export folders; with several folders it asks which, or always uses one). Only songs added after that's
turned on; the older ones are behind “Choose…”. The original file is written with its export date, so no computer
takes it for a new export. The code is in `app/src/lib/folderSongs.web.ts`.

**Files** (sidebar, desktop app only) shows those folders as they are on disk. Moving, renaming and deleting there
does it to the real files (`desktop/src-tauri/src/files.rs`, nothing outside the folders, never over another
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

On Windows the chosen app icon is set on the window, the taskbar, the icon by the clock and Pocket's own shortcuts
(`windows_icon` in `lib.rs`), again at every start.

There are four icons: Dark, Light, Dark mono and Light mono (the ball in the color of the ring). `icons/variants/render-tile.swift` draws the
Mac and iPhone ones, `render-disc.swift` the Windows ones; how to run them is at the top of each file.

Windows installers must be built on Windows (or CI) — `npm run build` there produces them.
