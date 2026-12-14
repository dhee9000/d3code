#!/bin/sh
# Regenerates core/ui/fonts/gadget_font_<size>.c (Atkinson Hyperlegible Next Medium, for text)
# and gadget_font_<size>b.c (SemiBold, for titles): Western and Central European text plus the
# Phosphor marks the screens use. Needs node (for npx) and curl.
# usage: gen-fonts.sh [bpp] [--kerning]      defaults: 4 bpp, no kerning
set -eu

bpp=${1:-4}
kerning=--no-kerning
[ "${2:-}" = "--kerning" ] && kerning=

converter=lv_font_conv@1.5.3
text_sizes="12 14 16 20"
title_sizes="14 16 22"

# Every download is pinned to a commit and checked against its hash.
text_base=https://raw.githubusercontent.com/googlefonts/atkinson-hyperlegible-next/7925f50f649b3813257faf2f4c0b381011f434f1/fonts/ttf
text_font=AtkinsonHyperlegibleNext-Medium.ttf
text_sha=dd50b08b3c560846097d23baaaf6a97ffa20dd077115d23c59df68083b9ea05e
title_font=AtkinsonHyperlegibleNext-SemiBold.ttf
title_sha=8e2fff779f35ac25239656bb0f3b2bd35959a2009e3dd21a12141c3b9030362b
icon_base=https://raw.githubusercontent.com/phosphor-icons/web/3d40a3eaa73b25d20d263f0e1e55c9fed3e66809/src
fill_font=Phosphor-Fill.ttf
fill_sha=a53f5d2630cab5e3b7536ecb9d69d71519a2190298c22b1f8d770dd37bc2940a
bold_font=Phosphor-Bold.ttf
bold_sha=10a0a1cb4f8156a420f9f84cf34c4e9871e58ed2ddea1f6a8079ad07243a7fb2
# Lends the few letters the text face lacks, so coverage is what it was under Montserrat.
gap_base=https://raw.githubusercontent.com/lvgl/lvgl/v9.3.0/scripts/built_in_font
gap_font=Montserrat-Medium.ttf
gap_sha=421f26b23e2be6b98373d32acd3cb2897b154d4bf0a77d26534ce476e4cbed53

# Basic Latin, Latin-1 Supplement, Latin Extended-A, Romanian comma-below letters, then dashes,
# quotes, daggers, bullet, ellipsis, per mille, guillemets, euro, trade mark, minus and the
# comparison signs. The face has no U+2010 or micro sign of its own: its hyphen and Greek mu
# stand in.
basic=0x20-0x7E
text_ranges="$basic,0xA0-0xAC,0xAE-0xB4,0xB6-0x107,0x10A-0x113,0x116-0x11B,0x11E-0x123,0x126,0x127,0x12A,0x12B,0x12E-0x133,0x136,0x137,0x139-0x13E,0x141-0x148,0x150-0x155,0x158-0x15B,0x15E-0x165,0x16A,0x16B,0x16E-0x17E,0x218-0x21B,0x2013,0x2014,0x2018-0x201A,0x201C-0x201E,0x2020-0x2022,0x2026,0x2030,0x2039,0x203A,0x20AC,0x2122,0x2212,0x2248,0x2260,0x2264,0x2265,0x2D=>0x2010,0x3BC=>0xB5"
# Esperanto, Sami and a few rarer letters, and the primes.
gap_ranges=0x108,0x109,0x114,0x115,0x11C,0x11D,0x124,0x125,0x128,0x129,0x12C,0x12D,0x134,0x135,0x138,0x13F,0x140,0x149-0x14F,0x156,0x157,0x15C,0x15D,0x166-0x169,0x16C,0x16D,0x17F,0x2032,0x2033
# The marks, moved to the code points ui_fonts.h names (UI_ICON_*). Add one here and there
# when a screen starts using it. Filled ones, in order: needs you, quiet, battery empty to full
# and charging, approval, question, done, failed, not paired.
fill_ranges='0xE5E8=>0xF103,0xE0D4=>0xF104,0xE0BE=>0xF105,0xE0C4=>0xF106,0xE0C6=>0xF107,0xE0C2=>0xF108,0xE0C0=>0xF109,0xE0BA=>0xF10A,0xE57E=>0xF10C,0xE3E8=>0xF10D,0xE184=>0xF10E,0xE4F8=>0xF10F,0xEB56=>0xF111'
# Drawn as lines: online, connecting, offline, working and back, then the four arrows in their
# own Unicode places.
bold_ranges='0xE4EA=>0xF100,0xE4EC=>0xF101,0xE4F2=>0xF102,0xEB44=>0xF10B,0xE138=>0xF110,0xE058=>0x2190,0xE08E=>0x2191,0xE06C=>0x2192,0xE03E=>0x2193'

out=$(cd "$(dirname "$0")/../core/ui/fonts" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"

fetch() { # file base sha256
  curl -fsSL -o "$1" "$2/$1"
  if command -v sha256sum >/dev/null 2>&1; then sum=$(sha256sum "$1"); else sum=$(shasum -a 256 "$1"); fi
  [ "${sum%% *}" = "$3" ] || { echo "$1: checksum mismatch" >&2; exit 1; }
}
fetch "$text_font" "$text_base" "$text_sha"
fetch "$title_font" "$text_base" "$title_sha"
fetch "$gap_font" "$gap_base" "$gap_sha"
curl -fsSL -o "$fill_font" "$icon_base/fill/$fill_font"
curl -fsSL -o "$bold_font" "$icon_base/bold/$bold_font"
for pair in "$fill_font:$fill_sha" "$bold_font:$bold_sha"; do
  file=${pair%%:*}
  if command -v sha256sum >/dev/null 2>&1; then sum=$(sha256sum "$file"); else sum=$(shasum -a 256 "$file"); fi
  [ "${sum%% *}" = "${pair##*:}" ] || { echo "$file: checksum mismatch" >&2; exit 1; }
done

metric() { # file field
  sed -n "s/^ *\.$2 = \([0-9]*\),.*/\1/p" "$1"
}

generate() { # name face size
  name=$1 face=$2 size=$3
  # Line metrics start from Basic Latin alone, then the line is opened to 1.2 times the size
  # with the extra split above and below. An accent on a capital reaches into the leading above
  # it, and a label draws a quarter of a line outside its box, which is room enough.
  npx --yes "$converter" --font "$face" -r "$basic" --size "$size" --bpp 1 --format lvgl \
    --no-compress --no-kerning --lv-font-name metrics -o metrics.c
  # shellcheck disable=SC2086
  npx --yes "$converter" --font "$face" -r "$text_ranges" --font "$gap_font" -r "$gap_ranges" \
    --font "$fill_font" -r "$fill_ranges" --font "$bold_font" -r "$bold_ranges" \
    --size "$size" --bpp "$bpp" --format lvgl --no-compress $kerning --lv-font-name "$name" -o "$name.c"
  line_height=$(metric metrics.c line_height)
  base_line=$(metric metrics.c base_line)
  wanted=$(((size * 6 + 2) / 5))
  if [ "$wanted" -gt "$line_height" ]; then
    base_line=$((base_line + (wanted - line_height) / 2))
    line_height=$wanted
  fi
  awk -v line_height="$line_height" -v base_line="$base_line" '
    /^#ifdef LV_LVGL_H_INCLUDE_SIMPLE/ { print "#include \"../ui_fonts.h\""; skipping = 1; next }
    skipping { if ($0 ~ /^#endif/) skipping = 0; next }
    /^ *\.line_height = / { sub(/= [0-9]+,/, "= " line_height ",") }
    /^ *\.base_line = / { sub(/= [0-9]+,/, "= " base_line ",") }
    /^ *\.fallback = NULL,/ { sub(/NULL/, "GADGET_FONT_FALLBACK_PTR") }
    { print }
  ' "$name.c" >"$out/$name.c"
  echo "$out/$name.c"
}

for size in $text_sizes; do generate "gadget_font_$size" "$text_font" "$size"; done
for size in $title_sizes; do generate "gadget_font_${size}b" "$title_font" "$size"; done
