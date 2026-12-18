#!/bin/sh
# Offline test of ios/PlaybackEngine.swift on macOS: renders faster than real time and checks every
# output sample (gapless loop wraps, seeks landing on the next sample, loop edits, end of track)
# for WAV, MP3 and AAC. Needs Xcode and ffmpeg.  Run: sh modules/pocket-player/test/run.sh
set -e
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
ffmpeg -loglevel error -y -f lavfi -i "sine=frequency=220:duration=6,volume=0.5" -f lavfi -i "anoisesrc=d=6:a=0.2" \
  -filter_complex "[0][1]amix=inputs=2,aformat=channel_layouts=stereo" -c:a libmp3lame -b:a 192k "$work/test.mp3"
# PNS off: AAC noise substitution is random at decode time, so a mid-file start never matches a
# straight decode (players are fine with it; a bit-exact test is not).
ffmpeg -loglevel error -y -i "$work/test.mp3" -c:a aac -aac_pns 0 -b:a 192k "$work/test.m4a"
xcrun swiftc -O -suppress-warnings -o "$work/enginetest" "$here/main.swift" "$here/../ios/PlaybackEngine.swift"
"$work/enginetest" "$work"
