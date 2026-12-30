#!/bin/zsh
# raw clips -> the page's videos and stills
O=${1:-${0:A:h}/../landing/media}; O=${O:A}; cd /tmp/pk/land; mkdir -p $O; X=(nice -n 15 ffmpeg -v error -y -threads 4)
V=(-c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -movflags +faststart -an -g 120)
$X -ss 4.7 -i raw/import.mp4 -vf fps=60 $V $O/import.mp4
$X -i raw/share1.mp4 -i raw/share2.mp4 -filter_complex "[0]settb=1/60,fps=60[a];[1]settb=1/60,fps=60[b];[a][b]xfade=transition=fade:duration=0.35:offset=3.9" $V $O/share.mp4
for n in library notes compare editor; do $X -i raw/$n.mp4 -vf fps=60 $V $O/$n.mp4; done
for n in phone1 phone2; do $X -i raw/$n.mp4 -vf "fps=60,scale=786:-2:flags=lanczos" $V $O/$n.mp4; done
$X -i raw/c_search.mp4 -vf "fps=60,crop=1272:954:262:0" $V $O/search.mp4
for n in collect todo stems tags listen; do $X -i raw/c_$n.mp4 -vf "fps=60,crop=1272:954:520:0" $V $O/$n.mp4; done
for f in $O/*.mp4; do $X -i $f -frames:v 1 -q:v 3 ${f%.mp4}.jpg; done

# The cards' pictures come from later in their clip: the same seconds as data-from in landing/index.html.
for x in search:2.2 stems:1.2 collect:2.4 tags:2.6 listen:2.5; do $X -ss ${x#*:} -i $O/${x%:*}.mp4 -frames:v 1 -q:v 3 $O/${x%:*}.jpg; done
