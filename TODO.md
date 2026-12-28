# Pocket: later

Ideas we've agreed to build, but not yet.

## High priority
- **The editor on the phone (next).** iPhone app and phone browsers. It's only on the computer so far; phone browsers say so. The clip logic (`shared/edit.ts`) and the native
  file reader (`app/src/lib/wavFiles.ts`, `AudioConverter.swift`) can be used as they are; it needs a touch timeline and playback.
- **Folders on the iPhone.** The Files page shows real files, so it's on the computer only. The phone could show the same
  folders to look through (nothing to move there).

## Files, what's left
- What's known about each file is kept on one computer; a second computer with the same folder asks its own questions.
- Deleting there goes to the Trash, and ⌘Z can't take it back out.

## Editor (beta), what's left
- Projects are saved on one computer only; they don't sync, and undo doesn't go back past reopening one.
- It saves WAV only; MP3 would need an encoder.
- One track: clips play one after the other, not on top of each other.

## Feedback still to come
- A friend is going to list what bothered them in other music apps they've used. Add those here when they arrive.

## Parked earlier
- Activity tab (who listened, what changed).
- Smart filters (saved searches).
- CarPlay browsing. Apple has to grant the `com.apple.developer.carplay-audio` entitlement first. Now Playing already shows in the car.
- Sign in with Apple on the web (needs an Apple Services ID).
- Rate-limit sign-in attempts.

## Suggested 2026-12-21 (not agreed yet)

Gaps worth closing first:
- **Device-only songs, the rest of it.** The iPhone share sheet and the desktop export folder still always upload; device-only songs can't go in collections; there's no way to take a cloud song back to one device.
- **Emailed password codes.** Built, but off until there's a domain to send from (README, "Password emails").
- **Export folder on an external or network drive.** Pocket can lose access to it after a restart until the folder is chosen again.

Nice to have:
- **Equal loudness when comparing versions**, so the louder mix doesn't win just for being louder (loudness is already measured).
- **Notifications** when someone comments on a shared link, or a new export is ready on the phone.
- **Speed and pitch** (slowed, sped up, try another key).
- **Download a whole song or collection as a zip**, stems included.
