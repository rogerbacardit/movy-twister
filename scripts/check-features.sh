#!/usr/bin/env bash
# check-features.sh — refuse to ship a ui.js that is missing a feature we already built.
# Add a line to FEATURES whenever a feature lands: "name|grep pattern in ui.js".
# Also warns when another branch holds commits this one lacks.
set -u
DIR="$(cd "$(dirname "$0")/.." && pwd)"
UI="${1:-$DIR/ui.js}"
FEATURES=(
  "Shift+(+/-) track bank|bankStep"
  "KO FX on Live pads|KOFX_PAD_MODE"
  "Set base (chains.base.json)|chains.base.json"
  "Kit favourites (Twister)|movy-favorites.json"
  "Scene pages / 32 scenes|SCENE_PAGES"
  "Web manager (liveset overrides *)|slOverNow"
  "Module +/- octave (plus_minus_param)|plusMinusKey"
  "Night mode (Shift+volume LED brightness)|movy-night.txt"
  "Favourites page + Mute-fav (VIEW_FAVS)|VIEW_FAVS"
  "Web kits page (/kits, DR32 into T1)|kit_cat_items"
  "Web kits page: DR32 pad panel|padWatch"
  "Web kits page: RithmGen panel|genWatch"
  "Sounds + notes from outside (Movy MCP)|soundLoad"
  "Web PRESET page: tracks and devices|devWatch"
  "Web PRESET page: own presets|ownSave"
  "Web SONG page opens Sets|setOpen"
  "USB OUT per track|usbmap"
  "USB AUDIO: main out to a computer (Settings)|usbAudio"
  "Loop+step = loop length|loopLengthStep"
  "Loop+arrows = move the loop|loopCanMove"
  "Held pads told to modules (RithmGen Beat Repeat)|held_pads_param"
  "KO FX from the Maschine buttons (ch 16 CC 102+)|KO FX LOADING"
  "Track 1 pad colours to the Maschine|extPadsTick"
  "Touch strip bends the held KO FX|kofxBend"
  "Slow choice knobs a module asks for (Orchestra)|knob_detents"
  "Captured chords on screen (ChordGen)|clip_notes_param"
  "Web SONG page renames Sets|setRename"
  "Web SONG page: automatic song from column 1|bad init"
  "Web SONG page: clip editor|clipNotes"
)
# The same for what lives in the engine and the host: "name|file|grep pattern".
SOURCES=(
  "Clip editor: page|host/web/index.html|function editClip"
  "Clip editor: engine|engine/crates/seq-core/src/command.rs|\"nadd\" =>"
  "Instrument and knob changes are saved: engine|engine/crates/movy-dsp/src/lib.rs|fn chain_edited"
)
bad=0
for s in "${SOURCES[@]}"; do
  IFS='|' read -r name file pat <<<"$s"
  grep -qs -- "$pat" "$DIR/$file" || { echo "⚠️  MISSING in $file: $name  (pattern: $pat)"; bad=1; }
done
for f in "${FEATURES[@]}"; do
  name="${f%%|*}"; pat="${f#*|}"
  grep -q -- "$pat" "$UI" || { echo "⚠️  MISSING in ui.js: $name  (pattern: $pat)"; bad=1; }
done
cur="$(git -C "$DIR" branch --show-current)"
for b in $(git -C "$DIR" for-each-ref --format='%(refname:short)' refs/heads/v037-* refs/heads/brain-web-manager); do
  [ "$b" = "$cur" ] && continue
  n=$(git -C "$DIR" rev-list --count HEAD.."$b")
  [ "$n" -gt 0 ] && echo "⚠️  branch $b has $n commit(s) NOT in $cur"
done
[ $bad = 1 ] && { echo "REFUSING: features lost. Fix before deploying (or FORCE=1)."; [ "${FORCE:-0}" = 1 ] || exit 1; }
echo "features check: OK"
