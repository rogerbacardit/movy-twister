# Web manager API v2 (design v8) — server contract

Scope: data model + pure ops (`src/brain/web-api*.ts`) + persistence. Transport is unchanged
(ops are JSON objects `{op, id?, ...}` popped from the host mailbox, results in `snapshot.lastOps`).
Everything new is OPTIONAL with a default equal to today's behaviour; old files read as before.
`web-api.ts` returns errors as plain strings; rejected ops change nothing and do not bump `v`.

## Storage

| Datum | Where | Writer |
|---|---|---|
| `sceneNames[8]`, `color` of a Set | `Sets/<id>/ui-state.json` -> `brain.sceneNames`, `brain.color` | UI only |
| `stepEnd[]`, `stepMute[]`, `stepIntro` of a Brain song | same `brain.songs[i]` | UI only |
| per-liveset overrides `over`, `from`, ARCHIVED | `setlists.json` | UI only |

Decision: scene names / color live INSIDE the `brain` object (not as a sibling key) because the Move
re-serialises ui-state.json from its own state (`serializeUiState`) and would drop an unknown sibling;
`brainParse`/`brainSerialize` now carry them, so the Move preserves them. `v` stays 1.
Closed Sets: same `safeWrite` + keep-other-fields path as before; an unreadable file is never overwritten.
Open Set: live store (`brainWebApply`). Chains/seq-state are never written.

- `sceneNames`: 8 strings, <=8 chars, uppercase printable ASCII, `''` = unnamed. Omitted when all empty.
- `color`: 0-15; omitted = default (pad color). Snapshot publishes `-1` for "default".
- `stepEnd[i]` = `{glide:boolean, ramp:0-16}` (default `{false,0}`), `stepMute[i]` = 16-bit mask of muted
  tracks (bit t = track t, default 0), `stepIntro` = index of the INTRO section or absent (-1).
  Parallel to `order`/`stepBars`, padded to `order.length`. Absent arrays = all defaults.
  Repetitions are NOT stored: web computes `repeats = bars / loopBars(scene)` and writes `stepBars`.
- `setlists.json` songs: `{uuid, name, over?, from?}`. `over` = partial overrides on the Set's FIRST Brain song:
  `{bpm?, key?, end?, steps?: {order[], stepBars[], stepEnd?[], stepMute?[], stepIntro?}}`.
  `steps` replaces the whole section list (stepBars always full length). Effective song = base + over.
  Top-level `archived: {songs:[...]}` is the ARCHIVED liveset (omitted when empty). It is kept OUT of `lists`
  so the Move's setlist screens and the 16-liveset limit never see it. `from` = origin liveset name (<=12).

## Snapshot (additions only)

```
brains[setId] = { intro, sceneNames:[8 str], color:-1..15,
  songs:[{ name,bpm,key,end,ramp,bridge,bars,order,stepBars,
           stepEnd:[{glide,ramp}] | [], stepMute:[int] | [], stepIntro:-1..n,
           steps:[{scene,bars,glide,ramp,mute,intro:boolean}] }] }
setlists = [{ id,name,active, songs:[{set,name, over?, eff?, from?}] }, ...,
            { id:'archived', name:'ARCHIVED', archived:true, active:false, songs:[...] }]   // always last
limits = { livesets:16, livesetSongs:32, sections:128, tracks:16, scenes:8, setSongs:8, archived:512 }
```
`over` is the stored object; `eff` (only when `over` exists) = `{bpm,key,end,steps:[...]}` already merged.

## Operations

Set/song addressing: `set` (Set id) + `song` (index in that Set's Brain). Liveset addressing for section ops:
`list` (liveset id) + `pos` (position in it) instead of `set`/`song`: the op edits the EFFECTIVE song and
stores the result in `over.steps` (dropped again when equal to the base). `list:'archived'` is rejected.

Unchanged: `songSet`(name,bpm,key,end,ramp,intro,bridge), `songSteps`, `songAdd`, `songDel`, `setlistSongDel`,
`setlistOrder`, `setlistSongSet` (changing the Set drops `over`/`from`).
Aliases kept for the current page: `setlistAdd`=`lsAdd`, `setlistDel`=`lsDel`, `setlistRename`=`lsRename`,
`setlistSongAdd`=`lsSongAdd`, `setlistSongMove`=`lsSongMove`.

Sections (decision: reuse `stepAdd/stepDel/stepMove/stepBars`, add the rest; both addressings):
- `stepAdd {at,scene,bars?}`, `stepDel {step}`, `stepMove {step,dir:-1|1}`, `stepBars {step,bars:0-64}` (repeats -> bars)
- `stepScene {step,scene:0-7}`
- `stepEnd {step, glide?:boolean, ramp?:0-16}` (at least one)
- `stepMute {step, mask:0-65535}`
- `stepIntro {step:-1..n-1}` (-1 = none; only one INTRO). Insert/delete/move keep it on its section.

Any song or section op may carry `init {scene,bars}`: if the Set has no song yet, it gets one with that single section
before the op runs; ignored otherwise (`bad init` when out of range). The page shows such a Set with an automatic song
(column 1) and sends `init` with every edit until the snapshot has the real one.

Set level (Set addressing only): `setSceneName {set,scene:0-7,name}` (uppercased, <=8, printable ASCII, `''` clears),
`setSetColor {set,color:-1..15}` (-1 = default).

Livesets: `lsAdd {name?}`, `lsDel {list}`, `lsRename {list,name}` (1-12 chars, uppercased),
`lsClone {list}` (deep copy incl. `over`), `lsSongAdd {list,set,name?,at?}`, `lsSongMove {list,song,dir|to}`,
`lsSongOver {list,song,field,value|null}` (field = bpm|key|end|steps; `null` unsets; `steps` value as in Storage),
`lsSongReset {list,song}` (drop all overrides),
`lsSongDefault {list,song}` (SAVE AS SET DEFAULT: the effective song replaces the Set's first Brain song, the entry's `over` is dropped; other livesets without overrides pick it up), `lsSongArchive {list,song}` (moves to ARCHIVED with `from`),
`lsSongRestore {song,to?}` (index in ARCHIVED -> liveset `to`, default = the one named `from`),
`lsSongDeleteForever {song}` (ARCHIVED only).
ARCHIVED (`id:'archived'`): cannot be added/deleted/renamed/cloned/reordered/overridden; unlimited songs (cap 512).

Limits: 16 livesets (ARCHIVED excluded), 32 songs per normal liveset, 128 sections, 16 tracks (mute mask),
8 scenes, 8 songs per Set. Names: liveset <=12 (Move screen width), scene <=8.

Errors (strings): `bad op`, `unknown op`, `no such set`, `no such song`, `no such step`, `no such setlist`,
`no such liveset song`, `set has no song`, `ARCHIVED is a system liveset`, `too many setlists`, `setlist is full`,
`archive is full`, `name must be a non-empty string`, `name too long`, `bad scene name`, `scene out of range`,
`color out of range`, `step ... out of range`, `mask out of range`, `ramp out of range`, `glide must be boolean`,
`bad override field`, `bad steps override`, `song cannot move that way`, `no target liveset`, `unknown field`.
Service-level: `editing on the Move`, `stop before deleting a song`, `set file unreadable`, `could not save ...`.

## Clip ops (open Set only)

`clipDel {set,track,slot}`, `clipCopy {set,track,from,to,replace?}`, `clipMove {set,track,from,to,replace?}`.
Run by `web-clip.ts` with the engine's own session verbs (`clipdelat`, `clipcopy`+`clippaste`); `set` must be the
open Set (`snapshot.open`), else `open this Set on the Move to edit its clips`. Errors: `track out of range`,
`slot out of range`, `no clip there`, `slot occupied` (unless `replace:true`), `same slot`,
`stop before editing clips` (delete / move while playing). Note: they overwrite the engine's clip clipboard and select the pasted slot.

`clipNotes {set,track,slot,edits?,len?,g?}` (`web-notes.ts`) edits the notes of any clip: `edits` = up to 256 of
`['a',tick,gate,pitch,vel]` (put a note) and `['d',tick,pitch]` (take one away), applied in order; `len` = the clip's
length in steps (1-256), applied first; `g` = `[a-z0-9]{1,16}`, the gesture: ops that share it make one undo step on
the Move. One of `edits` / `len` is needed. 24 ticks = one step. Tick and pitch are as STORED: `/api/set/<id>` gives a
clip's transpose as `tr` (absent when 0), and what is heard is `pitch + tr`. An op is at most 4095 bytes, so a page
sends about 100 edits at a time. Allowed while playing: the engine verbs behind it (`nadd`, `nrem`, `nlen`) neither
select nor launch the clip. An empty slot becomes a clip with its first note or length. Errors: `bad edits`, `bad edit`,
`steps out of range`, `no clip there` (only removals, empty slot), and those above. The page is `host/web/roll.mjs`,
bundled as `/roll.js`; the engine's file lags about 2 s, so a client keeps its own copy meanwhile.

Still needing Rust: change module/preset on a track, "save as USER preset".

## Pendiente: scheduler (NOT implemented)

`sched.ts` ignores all of this: `stepEnd` (glide/ramp per section end), `stepMute`, `stepIntro`, per-liveset
`over` (effective song = base + over, needs resolving when a song is launched from a liveset), `sceneNames`,
`color`. They are only stored and published. `effSong(base, over)` in `brain/over.ts` is the resolver to use.

## Preset page (`GET /preset`, `src/brain/web-dev.ts`, `src/brain/web-own.ts`)

The page is `host/web/preset.html` + `/knobs.js` (`host/web/knobs.mjs`: Schwung's pinned page code, bundled by
`scripts/gen-web-js.mjs`) + `/catalog.js` (names, families and preset lists, `scripts/gen-web-catalog.py`).
What is too large or changes too often for the snapshot is a DOCUMENT, `GET /api/doc/<n>` (PIN):
- 0-3: the contract of the watched track's midi_fx1, synth, fx1, fx2: `{t,slot,mod,hier,params,canvas}`
- 4: the watched values, `{t,v:{"synth:cutoff":"0.5"}}`; a change sends the SSE `event: live`
- 5: the installed modules, `{synth:[ids],fx:[ids],midi:[ids]}`

- `devWatch {track,keys:["slot:param"],add?}`: what to read, 192 keys at most. A list over an op's 4 KB goes in several, the
  later ones with `add:true`. Say it again within 3 minutes or the Move stops reading. New keys are read at once; after that
  32 a look, in turns, those that move in every look.
- `devSet {set,track,key,v}` (a knob turn: one gesture, one undo), `devClear {set,track,slot}`
- `trackSelect {set,track}`, `trackVol {set,track,v:0-1}` (fader travel), `trackStop {set,track}`, `transportPlay {set}`
- `favSet {module,key:"bank|index|name",on}`: the Move's own favourites
- `setOpen {set,onBar}`: at once when stopped; `onBar` waits for the bar while playing
- `setRename {set,name}`: any Set of the library, open or not; 1-48 printable ASCII, case kept. Errors: `bad Set name`, `no such Set`
- `ownSave|ownOver|ownLoad|ownDel|ownFav {set,track,slot,module,name,on?}`: the user's presets, in
  `/data/UserData/schwung/presets/<module>/<name>.json` (Schwung's format). A `:state` that cannot be read is never written.

`snapshot.play` (always) = the transport runs. While a page watches: `snapshot.dev = {sel,play,bpm,tracks:[{m:[4 ids],p:preset,
v:[fader,dB]}|null],clips:[[mask,playing,queued]],more:[tracks with clips above 8],w:{t,rev:[4]},favs}` and
`snapshot.own = {list:{module:[names]},favs:{module:[names]},at:{"<track><slot>":{mod,name}}}`. A document is worth
fetching when its `w.rev` moves.
`soundLoad` takes `at` (`synth` by default, `midi_fx1`, `fx1`, `fx2`); `kitList`, `kitLoad` and `kitFav` take `track` (0 by default).

## Kits page (`GET /kits`, `src/brain/web-kits.ts`)

`kitList {}` scans the drum kits (8 files per web tick) and keeps `snapshot.kits` alive for 5 minutes.
`kitLoad {cat,name}` loads one into DR32 on track 1. `ok` only means accepted; the outcome is `kits.load.st`.
`kitFav {cat,name,on}` stars a kit in `movy-favorites.json`, the list the Move's own gestures use; `kits.favs` = ["cat/name"].
`kits = {ready, list:{category:[names]}, t1:{mod, kit:"cat/name"|""}, load?:{n,key,st:loading|ok|error,error?}}`.
Errors: `no such kit`, `T1 has no DR32`, `DR32 did not load it`, `DR32 does not list it yet: reload the module`.
`GET /api/kit-samples` -> `{"cat/kit":[sample names]}` (read by the web thread, web_lib.c), for the search.
Uses `kit_cat` + `kit_index` (worker-thread load), never the `kit` path (reads the card on the audio thread).

## Making music from outside (`src/brain/web-make.ts`; client: the `movy-mcp` server)

Open Set only (`set` = `snapshot.open`). Tracks 0-15, slots 0-31.
- `soundLoad {set,track,module,preset?:{key,index,name?,nameKey?},replace?}`: a synth and, once it is up, its preset
  (`synth:<key>` = index, checked against `name`). `ok` only means accepted; the outcome is
  `snapshot.make = {n,track,module,st:loading|ok|error,preset?,error?}`. Undoable.
- `clipWrite {set,track,slot,steps:1-256,notes:[[step,pitch,velocity,ticks]],replace?}`: 24 ticks = one step, up to 256
  notes, one undo. `replace` rewrites in place, so a playing clip goes on playing. An op is at most 4095 bytes.
- `clipLaunch {set,track,slot}`, `transportStop {}`.
- `trackMute {set,track,on}`, `trackSolo {set,track,on}`: sets, not toggles; solo is exclusive. Undoable. The state is
  `snapshot.mix = {mute:[tracks],solo:track|-1}`: the user's own mutes, unlike the Set file's, which a solo rewrites.
Errors: `that Set is not the one open on the Move`, `track has <module>`, `module not installed`, `bad preset`,
`still loading the last sound`, `slot occupied`, `steps out of range`, `bad notes`, `bad note`, `two equal notes on one step`, `no clip there`.
