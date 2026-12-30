/* browser-test/logic/web-notes.mjs — the page's clip editor: the op (brain/web-notes.ts) and
 * the note rules of the page (host/web/roll-model.mjs). Run by browser-test/logic.mjs. */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-notes (the clip editor):');
    const W = await import('../../dist/esm/brain/web-notes.js');
    const M = await import('../../host/web/roll-model.mjs');
    const mk = () => { const f = { sent: [] }; f.ctx = { openId: () => 'u1', clipExists: (t, s) => t === 1 && s === 0, gesture: (k, t, s, c) => f.sent.push([k, t, s, c.join(';')]) }; return f; };
    const op = (o) => ({ op: 'clipNotes', set: 'u1', track: 1, slot: 0, g: 'a1', edits: [['d', 30, 60], ['a', 48, 24, 61, 90]], ...o });
    let f = mk();
    eq('notes come and go in one gesture', W.noteOp(f.ctx, op()) + '|' + f.sent.join(), 'null|webclip:1:0:a1,1,0,nrem 1 0 30 60;nadd 1 0 48 24 61 90');
    f = mk();
    eq('the length goes first', W.noteOp(f.ctx, op({ len: 32 })) + '|' + f.sent[0][3].split(';')[0], 'null|nlen 1 0 32');
    f = mk();
    eq('an empty slot takes a note or a length, not a removal', [op({ slot: 3 }), op({ slot: 3, edits: [], len: 16 }), op({ slot: 3, edits: [['d', 0, 60]] })].map((o) => W.noteOp(f.ctx, o)).join('|') + f.sent.length, '||no clip there2');
    f = mk();
    const bad = [{ set: 'u2' }, { track: 16 }, { slot: 32 }, { len: 0 }, { len: 257 }, { g: 'a;b' }, { edits: [] }, { edits: 'x' }, { edits: [['a', 0, 24, 128, 90]] }, { edits: [['a', 0, 0, 60, 90]] }, { edits: [['a', 0, 24, 60, 0]] }, { edits: [['a', 6144, 24, 60, 90]] }, { edits: [['d', -1, 60]] }, { edits: [['d', 0, 60], ['z', 0, 60]] }, { edits: Array(257).fill(['d', 0, 60]) }];
    eq('anything wrong refuses it whole', bad.filter((b) => typeof W.noteOp(f.ctx, op(b)) !== 'string').length + '|' + f.sent.length, '0|0');

    const n = (tick, gate, pitch, vel = 100) => ({ tick, gate, pitch, vel }), s = (l) => M.sortNotes(l).map((x) => [x.tick, x.gate, x.pitch, x.vel].join(':')).join(' ');
    const win = { lo: 0, hi: 384, pmin: 0, pmax: 127 }, keys = (...l) => new Set(l.map(M.key));
    /* The same cases as the engine's own test (command.rs, a_put_note_ends_where_the_next_of_its_pitch_starts): the two must agree. */
    let l = []; for (const e of [[0, 200, 60, 100], [96, 200, 60, 100], [48, 200, 60, 90], [48, 24, 62, 90]]) l = M.put(l, n(...e), 384);
    eq('put: as the engine does', s(l), '0:48:60:100 48:48:60:90 48:24:62:90 96:200:60:100');
    eq('put: the same place is replaced', s(M.put(l, n(48, 12, 60, 33), 384)), '0:48:60:100 48:12:60:33 48:24:62:90 96:200:60:100');
    eq('put: never past the end', s(M.put([], n(360, 999, 70), 384)) + '|' + s(M.put([], n(383, 24, 60), 384)), '360:24:70:100|383:1:60:100');
    const a = [n(0, 24, 60), n(30, 10, 64), n(96, 48, 60)], b = M.move(a, keys(a[1]), 24, 2, win);
    eq('move: keeps the timing it was played with', s(b.notes) + '|' + [...b.sel], '0:24:60:100 54:10:66:100 96:48:60:100|' + (54 * 128 + 66));
    eq('move: a group stops as one at the edge', s(M.move(a, keys(a[1], a[2]), -999, 0, win).notes), '0:24:60:100 0:10:64:100 66:48:60:100');
    eq('move: and at the last key', s(M.move([n(0, 24, 120), n(0, 24, 60)], keys(n(0, 24, 120), n(0, 24, 60)), 0, 12, win).notes), '0:24:67:100 0:24:127:100');
    eq('diff: only what changed', JSON.stringify(M.diff(a, b.notes)), '[["d",30,64],["a",54,10,66,100]]');
    eq('diff: applied, it is the other clip', s(M.applyEdits(a, M.diff(a, b.notes), 384)), s(b.notes));
    eq('diff: a length or a velocity is one edit', JSON.stringify(M.diff([n(0, 24, 60)], [n(0, 48, 60)])) + JSON.stringify(M.diff(a, a)), '[["a",0,48,60,100]][]');
    eq('resize: up to the next note, never to nothing', s(M.resize([n(0, 24, 60), n(96, 24, 60)], keys(n(0, 24, 60)), 500, 1, win)) + '|' + s(M.resize([n(0, 24, 60)], keys(n(0, 24, 60)), -500, 1, win)), '0:96:60:100 96:24:60:100|0:1:60:100');
    eq('noteAt: inside, not at its end, not out of the loop', [M.noteAt(a, 23, 60, win)?.tick, M.noteAt(a, 24, 60, win), M.noteAt([n(400, 24, 60)], 410, 60, win)].join(), '0,,');
    eq('box: what it touches', [...M.inBox(a, 60, 20, 70, 60, win)].join(), [M.key(a[0]), M.key(a[1])].join());
    eq('remove, velocity', s(M.remove(a, keys(a[0]))) + '|' + s(M.setVel([n(0, 24, 60)], keys(n(0, 24, 60)), 900)), '30:10:64:100 96:48:60:100|0:24:60:127');
    const h = M.history('a', 3); h.push('b'); h.push('c'); h.push('d');
    eq('history: bounded, and a new step drops the redo', [h.undo(), h.undo(), h.undo(), h.redo(), (h.push('x'), h.canRedo()), h.now(), h.undo()].join(), 'c,b,,c,false,x,c');
}
