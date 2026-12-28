# Web manager: SONG | PRESET in one page

Agreed with the user on 2026-12-28. Read with `plans/web-manager/HANDOFF-2026-12-11.md` and `plans/web-manager/api-v2.md`.

## Goal
One web page with two views. SONG is today's Brain page. PRESET picks and edits the sound of any track of the
open Set. PRESET is designed for an iPad in landscape, mostly for preparing sounds, and must be safe while playing.

## Decisions
- **Top bar** shared: connection, PIN, open Set, `SONG | PRESET`. English, in the Brain page's frame, with the
  big coloured buttons and the Move-screen knobs of `/kits`.
- **`/kits` stays as it is**, as an index or documentation page.
- **Choosing a Set in SONG opens it on the Move.** Stopped: at once. Playing: ask `OPEN ON NEXT BAR` or `EDIT ONLY`.
  Tapping a track in SONG goes to PRESET with that track.
- **PRESET always works on the open Set.** Three columns (the user has a FOURTH in mind, still to be explained; the narrow list leaves room for it):
  1. **Tracks**: all 16, always visible: number, colour, synth, preset, mute, solo, volume. Empty ones dimmed; tapping
     one offers a synth. The selected track is synced both ways with the Move.
  2. **Presets** of the selected device: a quiet, narrow text list (220 px), not big buttons (user, 2026-12-28).
     Favourites first, then `MINE`, then groups or banks, their colour only a dot; a filter menu and search. A tap
     loads at once, also while playing. Only favourites carry a star in the list; there is no starring from the list.
  3. **Editor**, as dense as the screen allows (user, 2026-12-28; replaces "8 main knobs in ONE row"). One big card,
     normally the synth, shows its pages one after another, each name over its knobs; tabs appear only when they do not
     all fit, and then each tab holds several whole pages. The other slots share one rack below it, side by side, with
     at least their main knobs; `+10` in a title counts the hidden ones, and an empty slot is a narrow `+` tile. A
     knob that two pages share shows once per tab. Tapping a module makes column 2 show its presets, and gives it the
     big card if it does not fit whole in the rack. The same small knob everywhere, drawn on the card with no black
     box behind it. Below, the track's clips.
- **Changing a device**: a browser by family with the classic equivalent (`docs/modulos`), installed modules only, and
  the favourites of every synth on top (one tap loads synth and preset). Confirm when the slot already holds something.
- **The star button is in the editor.** Untouched preset: marks it as a favourite. Edited: asks for a name, saves a NEW
  preset and stars it. A factory preset is never overwritten. Own presets can be overwritten or deleted (confirm).
- **Unsaved edits**: the block says `EDITED`; choosing another preset loads it without asking (undo is on the Move).
- **Clips**: 8 per track, fixed, no paging. Launch, stop, copy, move, delete. Move and delete only when stopped (today's
  limit). The engine has 32 slots since 0.107.0: if a track holds a clip above 8, say so instead of hiding it.
- **Own presets** use Schwung's User Presets folder and format: `/data/UserData/schwung/presets/<module-id>/<name>.json`,
  the component's opaque `:state`. Never write when the `:state` read failed.

## Not in the first version
LFO, sends, master FX, note editing, own presets in the Move's favourites page (Mute + Capture).

## Known facts and gaps
- `soundLoad` (`web-make.ts`) loads a synth or an effect, and its preset, on any track.
- The DR32 pad panel of `/kits` is wired to track 1 only (`web-bind.ts`); kits load on any track since step 2.
- About 17 synths (Plaits, Forge, Fizzik…) and several effects have known preset names but no verified way to load them
  by index. They start with knobs only; their list is added once loading works.

## Order
1. Mockup of PRESET with demo data: `plans/web-manager/preset/`. One page, changed in place, no v2/v3.
2. Shared bar, tracks, presets and knobs of the synth.
3. MIDI FX and effects; changing a device.
4. Clips and own presets.
5. Opening Sets from the web.

## Status
2026-12-28: steps 1 to 5 built, tested against a stand-in Move (`host/dev/web-dev.sh --demo`). The dense editor is in the
real page too: 100 modules laid out at three iPad sizes, nothing lost or overlapping. Still to do: a check of every
control on the real Move, and the fourth column the user has in mind (about 200 px are free on an iPad).

How the knobs are the Move's: the page runs Schwung's pinned planner and drawing (`host/web/knobs.mjs`) over the contract
movy reads, with movy's own visibility rule. `browser-test/logic/web-knobs.mjs` compares every page of every module in
Schwung's fleet capture with movy's, pixel by pixel, before and after flipping each switch.
