# The landing page's clips

These scripts record the videos in `landing/media` from the real app, with a made-up account (Juno Vale),
made-up songs and drawn covers. Nobody's real library is in them. Kept out of `landing/` because everything
in there is published.

Everything runs against the local API and works in `/tmp/pk/land`. Needs Chrome, ffmpeg and sqlite3.

```sh
mkdir -p /tmp/pk/land/{audio,covers,raw}
cd api && cf dev --port 8788                      # leave it running
cd app && EXPO_PUBLIC_API_URL=http://localhost:8788 npx expo export -p web --output-dir /tmp/pk/land/dist
node clips/static.mjs                             # that build on port 8090, leave it running
node clips/covers.mjs
DB=<the .sqlite in api/.cloudflare/state/v3/d1> node clips/seed.mjs   # the account and its songs
node clips/v6.mjs                                 # the file "exported" in the import clip
node clips/scenes.mjs library                     # one clip at a time, or it gets choppy
clips/encode.sh                                   # raw clips -> landing/media, with their pictures
node clips/og.mjs                                 # the picture shown when the page is linked
node clips/page.mjs 1440 900                      # screenshots of the page, to check it
```

Scenes: library notes compare editor share1 share2 import phone1 phone2 c_search c_collect c_todo c_stems c_tags c_listen.
