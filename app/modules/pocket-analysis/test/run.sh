#!/bin/sh
# Checks AudioConverter.swift on this Mac: sh app/modules/pocket-analysis/test/run.sh   (needs ffmpeg and Xcode)
set -e
cd "$(dirname "$0")"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
cp main.swift ../ios/AudioConverter.swift "$T"
xcrun swiftc -O "$T/main.swift" "$T/AudioConverter.swift" -o "$T/test"
ff() { ffmpeg -loglevel error -y "$@"; }
PIC="-f lavfi -i testsrc=d=5:s=320x240:r=30"
SND="-f lavfi -i aevalsrc=0.5*sin(2*PI*440*t)|0.3*sin(2*PI*700*t):s=48000:d=5"
H264="-pix_fmt yuv420p -c:v libx264 -preset ultrafast -shortest"
ff $PIC $SND $H264 -c:a aac "$T/a.mov"
ff $PIC $SND $H264 -c:a aac "$T/a.mp4"
ff $PIC $SND $H264 -c:a pcm_s24le "$T/pcm.mov"
ff $PIC $H264 "$T/mute.mp4"
ff $SND -b:a 320k "$T/a.mp3"
ff $SND -ar 44100 -c:a flac "$T/a.flac"
ff $SND -ac 1 -c:a pcm_s16le "$T/mono.wav"
ff -f lavfi -i "aevalsrc=if(lt(t\,1)\,0.5\,0.05)*sin(2*PI*440*t):s=44100:d=2" "$T/half.wav"
ff -f lavfi -i "anullsrc=r=44100" -t 1 "$T/none.wav"
echo junk > "$T/junk.mp4"
"$T/test" "$T"
