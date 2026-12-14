#!/bin/sh
# Renders the demo screens of every simulator board, with no server and no window.
# usage: screenshots.sh path/to/gadget-sim out-dir
set -eu

sim=$1
out=$2
mkdir -p "$out"

for board in tall tall-touch wide round round-240; do
  "$sim" --board "host-$board" --demo --headless --script "wait:500,shot:$out/$board-board.bmp,down,ok,wait:700,shot:$out/$board-detail.bmp,down,hold:ok,wait:400,shot:$out/$board-approved.bmp,wait:3000,back,down,down,down,down,talk,wait:500,shot:$out/$board-summary.bmp,back,wait:200,demo:drop,wait:400,shot:$out/$board-offline.bmp,ok,wait:300,shot:$out/$board-offline-detail.bmp"
  "$sim" --board "host-$board" --demo --headless --script "wait:300,demo:revoke,wait:400,shot:$out/$board-unpaired.bmp"
  "$sim" --board "host-$board" --demo --headless --script "wait:300,demo:version,wait:400,shot:$out/$board-update.bmp"
done

for bmp in "$out"/*.bmp; do
  png="${bmp%.bmp}.png"
  if command -v sips >/dev/null 2>&1; then
    sips -s format png "$bmp" --out "$png" >/dev/null && rm "$bmp"
  elif command -v convert >/dev/null 2>&1; then
    convert "$bmp" "$png" && rm "$bmp"
  fi
done
