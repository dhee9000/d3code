#!/bin/sh
# Regenerates core/ui/fonts/gadget_font_<size>.c: Montserrat Medium for Western and Central
# European text plus the two Font Awesome marks the screens use. Needs node (for npx) and curl.
# usage: gen-fonts.sh [bpp] [--kerning]      defaults: 4 bpp, no kerning
set -eu

bpp=${1:-4}
kerning=--no-kerning
[ "${2:-}" = "--kerning" ] && kerning=

converter=lv_font_conv@1.5.3
sizes="12 14 16 20"
# The same files LVGL builds its own Montserrat from, so the look does not change.
upstream=https://raw.githubusercontent.com/lvgl/lvgl/v9.3.0/scripts/built_in_font
text_font=Montserrat-Medium.ttf
text_sha=421f26b23e2be6b98373d32acd3cb2897b154d4bf0a77d26534ce476e4cbed53
icon_font=FontAwesome5-Solid+Brands+Regular.woff
icon_url=FontAwesome5-Solid%2BBrands%2BRegular.woff
icon_sha=f4e42f6cd69e5dbdcccc0f2f5be136cebde0e427641e45403bf9173a92da95f4

# Basic Latin, Latin-1 Supplement, Latin Extended-A, Romanian comma-below letters, then dashes,
# quotes, daggers, bullet, ellipsis, per mille, primes, guillemets, euro, trade mark, arrows,
# minus and the comparison signs.
basic=0x20-0x7E
text_ranges=$basic,0xA0-0x17F,0x218-0x21B,0x2010,0x2013,0x2014,0x2018-0x201A,0x201C-0x201E,0x2020-0x2022,0x2026,0x2030,0x2032,0x2033,0x2039,0x203A,0x20AC,0x2122,0x2190-0x2193,0x2212,0x2248,0x2260,0x2264,0x2265
# LV_SYMBOL_MUTE and LV_SYMBOL_LEFT. Add a symbol here when a screen starts using it.
icon_ranges=0xF026,0xF053

out=$(cd "$(dirname "$0")/../core/ui/fonts" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"

fetch() { # file url sha256
  curl -fsSL -o "$1" "$upstream/$2"
  if command -v sha256sum >/dev/null 2>&1; then sum=$(sha256sum "$1"); else sum=$(shasum -a 256 "$1"); fi
  [ "${sum%% *}" = "$3" ] || { echo "$1: checksum mismatch" >&2; exit 1; }
}
fetch "$text_font" "$text_font" "$text_sha"
fetch "$icon_font" "$icon_url" "$icon_sha"

convert() { # name bpp text-ranges, then extra flags; reads $size
  font=$1 depth=$2 ranges=$3
  shift 3
  npx --yes "$converter" --font "$text_font" -r "$ranges" --font "$icon_font" -r "$icon_ranges" \
    --size "$size" --bpp "$depth" --format lvgl --no-compress "$@" --lv-font-name "$font" -o "$font.c"
}
metric() { # file field
  sed -n "s/^ *\.$2 = \([0-9]*\),.*/\1/p" "$1"
}

for size in $sizes; do
  name=gadget_font_$size
  # Line metrics come from Basic Latin alone, close to those of LVGL's own Montserrat, so lines
  # stay as tight as the layouts expect. An accent on a capital reaches into the leading above
  # it, and a label draws a quarter of a line outside its box, which is room enough.
  convert metrics 1 "$basic" --no-kerning
  # shellcheck disable=SC2086
  convert "$name" "$bpp" "$text_ranges" $kerning
  awk -v line_height="$(metric metrics.c line_height)" -v base_line="$(metric metrics.c base_line)" '
    /^#ifdef LV_LVGL_H_INCLUDE_SIMPLE/ { print "#include \"../ui_fonts.h\""; skipping = 1; next }
    skipping { if ($0 ~ /^#endif/) skipping = 0; next }
    /^ *\.line_height = / { sub(/= [0-9]+,/, "= " line_height ",") }
    /^ *\.base_line = / { sub(/= [0-9]+,/, "= " base_line ",") }
    /^ *\.fallback = NULL,/ { sub(/NULL/, "GADGET_FONT_FALLBACK_PTR") }
    { print }
  ' "$name.c" >"$out/$name.c"
  echo "$out/$name.c"
done
