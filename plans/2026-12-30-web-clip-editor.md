# Web clip editor (SONG page)

**Ask:** a click on a clip opens it large, to write, move, lengthen and delete its notes.

**Decisions**

- **New engine verbs, addressed by slot** (`nadd`, `nrem`, `nlen`; `seq-core/command.rs`). The step
  verbs act on the track's ACTIVE clip and `tog` launches it, so a web edit would have changed what
  plays. These neither select nor launch.
- **Only what changed is sent**, by exact tick and pitch. Rewriting the whole clip (`clipWrite`) is on
  the step grid and would have flattened a recorded take's timing.
- **One rule for note lengths**, in two places that must agree: `clip.rs put_note` and
  `host/web/roll-model.mjs put`. Both suites run the same cases.
- **The page keeps the truth for ~5 s.** The engine writes the Set's file about 2 s after an edit; the
  editor polls it every 4 s when idle and takes only NEWS in it (what was played on the Move).
- **Undo**: the page has its own (Cmd+Z); each gesture is also one undo step on the Move.
- `host/web/roll.mjs` is its own script (`/roll.js`): `index.html` is embedded with a 200 KB limit.

**Not done:** hearing a note as it is written, copy / paste, drum pad names on the keys, the
playhead, probability and automation (they are kept, not shown), and the editor in the PRESET page.

**Tests:** `cargo test` (seq-core), `browser-test/logic/web-notes.mjs`, `host/tests/test_web_lib.c`,
and `browser-test/web-clip-editor.mjs` (a real browser; not part of `npm test`).
