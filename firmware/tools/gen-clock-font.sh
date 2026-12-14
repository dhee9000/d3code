#!/bin/sh
# Regenerates core/ui/fonts/gadget_clock_<size>.c: the digits and colon of the idle face, in
# Fraunces 144pt Soft (SIL OFL). Needs node (for npx) and curl.
# usage: gen-clock-font.sh [weight]      default: Black
set -eu

weight=${1:-Black}
converter=lv_font_conv@1.5.3
# 64 for a 240 px round panel, 84 for the 172x320 panel either way up, 132 for 466 px round.
sizes="64 84 132"
# A commit, not a branch, so the outlines cannot change under the checksum.
upstream=https://raw.githubusercontent.com/undercasetype/Fraunces/7ccdec31c6028118dce3e47fe864e3744460371d/fonts/ttf
font=Fraunces144ptSoft-$weight.ttf
black_sha=6dbd287a4349fe295b6e209ad1bc0f14fa3a8abe1482cb2baaa483f5a15400c7

out=$(cd "$(dirname "$0")/../core/ui/fonts" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"

curl -fsSL -o "$font" "$upstream/$font"
if command -v sha256sum >/dev/null 2>&1; then sum=$(sha256sum "$font"); else sum=$(shasum -a 256 "$font"); fi
if [ "$weight" = "Black" ] && [ "${sum%% *}" != "$black_sha" ]; then
  echo "$font: checksum mismatch" >&2
  exit 1
fi

for size in $sizes; do
  name=gadget_clock_$size
  npx --yes "$converter" --font "$font" -r 0x30-0x3A --size "$size" --bpp 4 --format lvgl \
    --no-compress --no-kerning --lv-font-name "$name" -o "$name.c"
  awk '
    /^#ifdef LV_LVGL_H_INCLUDE_SIMPLE/ { print "#include \"lvgl.h\""; skipping = 1; next }
    skipping { if ($0 ~ /^#endif/) skipping = 0; next }
    { print }
  ' "$name.c" >"$out/$name.c"
  echo "$out/$name.c"
done
