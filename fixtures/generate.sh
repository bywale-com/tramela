#!/usr/bin/env bash
# Regenerates Tramela's synthetic, rights-cleared (CC0) test fixtures.
# Everything here is drawn from ffmpeg's built-in synthetic sources: colour
# fields, boxes and text. No people, likenesses or third-party media.
# Output is committed under fixtures/media/. After regenerating, run
# `node fixtures/manifest.js` to refresh SHA-256 values in fixtures.json.
set -euo pipefail
cd "$(dirname "$0")/media"
FONT="${FIXTURE_FONT:-/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf}"
COMMON=(-hide_banner -loglevel error -y -bitexact)
ENC=(-c:v libx264 -preset veryslow -crf 30 -pix_fmt yuv420p -movflags +faststart -an -threads 1 -fflags +bitexact -flags:v +bitexact)
BG="color=c=0xE9E3D8:s=640x360:r=24:d=4"

# Source: two figures (A left, B right) drifting horizontally.
ffmpeg "${COMMON[@]}" -f lavfi -i "$BG" -vf "\
drawbox=x=0:y=280:w=640:h=80:color=0xCFC6B6:t=fill,\
drawbox=x='120+20*sin(t*2)':y=130:w=90:h=150:color=0x3F5E8C:t=fill,\
drawbox=x='430+20*sin(t*2+1)':y=130:w=90:h=150:color=0x8C6A3F:t=fill,\
drawtext=fontfile=$FONT:text='A':x='155+20*sin(t*2)':y=190:fontsize=32:fontcolor=white,\
drawtext=fontfile=$FONT:text='B':x='465+20*sin(t*2+1)':y=190:fontsize=32:fontcolor=white,\
drawtext=fontfile=$FONT:text='SYNTHETIC FIXTURE · TWO FIGURES':x=16:y=16:fontsize=14:fontcolor=0x5A544B" \
  "${ENC[@]}" two-figures.mp4

# Source: failure drill (one figure).
ffmpeg "${COMMON[@]}" -f lavfi -i "$BG" -vf "\
drawbox=x=0:y=280:w=640:h=80:color=0xCFC6B6:t=fill,\
drawbox=x='275+30*sin(t*3)':y=130:w=90:h=150:color=0x6B4F7A:t=fill,\
drawtext=fontfile=$FONT:text='A':x='310+30*sin(t*3)':y=190:fontsize=32:fontcolor=white,\
drawtext=fontfile=$FONT:text='SYNTHETIC FIXTURE · FAILURE DRILL':x=16:y=16:fontsize=14:fontcolor=0x5A544B" \
  "${ENC[@]}" failure-drill.mp4

# Mock output template.
ffmpeg "${COMMON[@]}" -f lavfi -i "$BG" -vf "\
drawbox=x=0:y=280:w=640:h=80:color=0xCFC6B6:t=fill,\
drawbox=x='120+20*sin(t*2)':y=130:w=90:h=150:color=0xC4623F:t=fill,\
drawbox=x='430+20*sin(t*2+1)':y=130:w=90:h=150:color=0x8C6A3F:t=fill,\
drawbox=x=0:y=0:w=640:h=44:color=0x2B2824:t=fill,\
drawtext=fontfile=$FONT:text='MOCK OUTPUT — NOT A CHARACTER REPLACEMENT':x=16:y=14:fontsize=16:fontcolor=0xF2C14E" \
  "${ENC[@]}" mock-output.mp4

# Reference "characters": simple glyphs.
ffmpeg "${COMMON[@]}" -f lavfi -i "color=c=0xF4EFE6:s=256x256:d=1" -frames:v 1 -vf "\
drawbox=x=78:y=48:w=100:h=160:color=0xC4623F:t=fill,\
drawtext=fontfile=$FONT:text='EMBER':x=(w-tw)/2:y=220:fontsize=18:fontcolor=0x5A544B" ref-ember.png
ffmpeg "${COMMON[@]}" -f lavfi -i "color=c=0xF4EFE6:s=256x256:d=1" -frames:v 1 -vf "\
drawbox=x=78:y=48:w=100:h=160:color=0x5E7A4A:t=fill,\
drawtext=fontfile=$FONT:text='MOSS':x=(w-tw)/2:y=220:fontsize=18:fontcolor=0x5A544B" ref-moss.png

# Posters (first frame of each source).
for f in two-figures failure-drill mock-output; do
  ffmpeg "${COMMON[@]}" -ss 1 -i "$f.mp4" -frames:v 1 "$f.poster.png"
done
echo "fixtures generated"
