/* browser-test/logic/web-dev.mjs — the /preset page's Move side (brain/web-dev.ts): what it
 * reads, how often, and what each op does. Run by browser-test/logic.mjs. */

import { eq, ok, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-dev (tracks and devices for the /preset page):');
    const W = await import('../../dist/esm/brain/web-dev.js');
    const f = { sel: 0, level: {}, vals: { '2synth:cutoff': '0.5', '2synth:preset_name': 'Brass ' }, mods: { 2: ['', 'obxd', 'tapedelay', ''], 0: ['', 'dr32', '', ''] }, docs: {}, sent: [], reads: 0, writes: [], cmds: [], play: false, favs: {}, saves: true, hier: '{}', opened: [], cleared: [] };
    const ctx = {
        openId: () => 'u1', seq: (c) => f.cmds.push(c), playing: () => f.play, bpm: () => 120, selected: () => f.sel, select: (t) => { f.sel = t; },
        getMany: (t, ks) => { f.reads++; f.most = Math.max(f.most || 0, ks.length); return ks.map((k) => { const m = /^(\w+)_module$/.exec(k); return m ? (f.mods[t] || [])[W.DEV_SLOTS.indexOf(m[1])] || null : k === 'mix' ? String(f.level[t] ?? 0.75) : f.vals[t + k] ?? null; }); },
        contract: () => ({ hier: f.hier, params: '[]', canvas: '' }), write: (t, k, v, old) => { f.writes.push([t, k, v, old]); f.vals[t + k] = v; },
        clear: (t, s) => { f.cleared.push(t + s); f.mods[t][W.DEV_SLOTS.indexOf(s)] = ''; }, level: (m) => [+m, m + 'dB'], setLevel: (t, v) => { f.level[t] = v; return String(v); },
        session: (t) => ({ exist: t === 2 ? 0b100000001 : 0, playing: -1, queued: -1 }), favs: () => f.favs,
        favToggle: (m, k) => { const l = f.favs[m] ||= []; l.includes(k) ? l.splice(l.indexOf(k), 1) : l.push(k); return f.saves; },
        modules: () => ({ synth: ['obxd'], fx: [], midi: [] }), openSet: (id, bar) => { f.opened.push(id + bar); return null; },
        renameSet: (id, n) => { f.named = id + '=' + n; return id === 'u9' ? 'no such Set' : null; },
        doc: (n, j) => { f.docs[n] = JSON.parse(j); f.sent.push(n); return true; },
    };
    const op = (name, o) => W.devOp(ctx, { op: name, set: 'u1', track: 2, ...o });
    const ticks = (n) => { for (let i = 0; i < n; i++) W.devTick(ctx); };

    W.devReset(); ticks(200);
    eq('no page: nothing is read and nothing published', [f.reads, W.devSnap(ctx)].join(), '0,');
    eq('a page watches a track', op('devWatch', { keys: ['synth:cutoff'] }), null);
    eq('its devices, contracts and values are there at once', [f.docs[1].mod, f.docs[2].mod, f.docs[4].v['synth:cutoff'], f.docs[5].synth[0]].join(), 'obxd,tapedelay,0.5,obxd');
    const s = W.devSnap(ctx);
    eq('the snapshot: devices, preset, clips, one clip past the 8th', JSON.stringify([s.tracks[2].m[1], s.tracks[2].p, s.clips[2][0], s.more, s.w.t]), '["obxd","Brass",257,[2],2]');
    ticks(96); ok('every track is looked at within five seconds', W.devSnap(ctx).tracks.every(Boolean));

    f.sent = []; f.reads = 0; ticks(200);
    eq('at rest nothing is sent', f.sent.length, 0);
    ok(`and one bulk read a look at most (${f.reads} in 10 s)`, f.reads <= 200);
    f.vals['2synth:cutoff'] = '0.6'; ticks(4); eq('a knob turned on the Move reaches the page', f.docs[4].v['synth:cutoff'], '0.6');
    f.mods[2][1] = 'hera'; ticks(12); eq('so does another synth', f.docs[1].mod, 'hera');
    f.mods[2][1] = 'moog'; f.hier = null; ticks(60); eq('a synth still loading has no contract yet', f.docs[1].mod, 'hera');
    f.hier = '{"a":1}'; ticks(60); eq('and gets it when it answers', f.docs[1].mod, 'moog');

    eq('a knob write', op('devSet', { key: 'synth:cutoff', v: '0.7' }), null);
    eq('goes through with what was there, for the undo', JSON.stringify(f.writes.at(-1)), '[2,"synth:cutoff","0.7","0.6"]');
    eq('and the page sees it at once', f.docs[4].v['synth:cutoff'], '0.7');
    eq('bad writes', [{ key: 'synth:module', v: 'x' }, { key: 'synth:state', v: '{}' }, { key: 'mix', v: '1' }, { key: 'synth:a', v: 1 }, { key: 'lfo1:rate', v: '1' }, { key: 'synth:a', v: 'x'.repeat(2000) }].map((o) => op('devSet', o)).join(), Array(6).fill('bad op').join());
    eq('another Set, another track', [op('devSet', { set: 'u2', key: 'synth:a', v: '1' }), op('devSet', { track: 16, key: 'synth:a', v: '1' })].join('|'), 'that Set is not the one open on the Move|track out of range');
    eq('volume', [op('trackVol', { v: 0.5 }), f.level[2], op('trackVol', { v: 1.2 }), op('trackVol', { v: 'a' })].join(), ',0.5,bad op,bad op');
    eq('select, stop a track, play once', [op('trackSelect', { track: 5 }), f.sel, op('trackStop', {}), op('transportPlay', {}), (f.play = true) && op('transportPlay', {}), f.cmds.join(';')].join(), ',5,,,,stoptrk 2;play');
    eq('a device leaves its slot', [op('devClear', { slot: 'fx1' }), op('devClear', { slot: 'lfo' }), f.cleared.join()].join(), ',bad op,2fx1');
    eq('its track is not shown as empty meanwhile', W.devSnap(ctx).tracks[2].m[1], 'moog');
    f.mods[2][1] = 'hera'; W.devTouch(2); ticks(2); eq('a changed track is looked at first, contract included', [W.devSnap(ctx).tracks[2].m[1], f.docs[1].mod].join(), 'hera,hera');
    eq('a star, twice, and off', [op('favSet', { module: 'obxd', key: '|3|Bass', on: true }), op('favSet', { module: 'obxd', key: '|3|Bass', on: true }), f.favs.obxd.join(), op('favSet', { module: 'obxd', key: '|3|Bass', on: false }), f.favs.obxd.length].join(), ',,|3|Bass,,0');
    eq('no star for a bad key', [op('favSet', { module: '../x', key: '|3|B', on: true }), op('favSet', { module: 'obxd', key: 'Bass', on: true })].join(), 'bad op,bad op');
    f.saves = false; eq('a star that is not saved says so', op('favSet', { module: 'obxd', key: '|4|B', on: true }), 'could not save the favourites');
    eq('opening a Set', [W.devOp(ctx, { op: 'setOpen', set: 'u2', onBar: true }), W.devOp(ctx, { op: 'setOpen', set: '' }), f.opened.join()].join(), ',bad op,u2true');
    const ren = (set, name) => W.devOp(ctx, { op: 'setRename', set, name });
    eq('renaming a Set that is not the open one, case kept', [ren('u2', '  Paper Moon '), f.named].join(), ',u2=Paper Moon');
    eq('a Set that is not there', ren('u9', 'X'), 'no such Set');
    f.named = '';
    eq('no empty, long, non-ASCII or two-line name, and no id that would break the command',
        [ren('u2', '  '), ren('u2', 'x'.repeat(49)), ren('u2', 'Canción'), ren('u2', 'a\nb'), ren('u2', 5), ren('u2 x', 'A'), f.named].join(), 'bad Set name,bad Set name,bad Set name,bad Set name,bad Set name,bad op,');
    /* A dense page shows over a hundred knobs; the host refuses a read of more than 64 keys, on the audio thread. */
    const many = Array.from({ length: 150 }, (_, i) => 'synth:k' + i);
    for (const k of many) f.vals['2' + k] = '1';
    f.most = 0; op('devWatch', { keys: many.slice(0, 90) }); op('devWatch', { keys: many.slice(90), add: true });
    eq('150 knobs in two ops: all known at once', many.filter((k) => f.docs[4].v[k] === '1').length, 150);
    f.vals['2synth:k120'] = '2'; ticks(12); eq('one of them turned on the Move shows in half a second', f.docs[4].v['synth:k120'], '2');
    f.vals['2synth:k120'] = '3'; ticks(3); eq('and then follows at every look', f.docs[4].v['synth:k120'], '3');
    ok(`no read is larger than 32 keys (${f.most})`, f.most <= 32);
    eq('too many', op('devWatch', { keys: Array.from({ length: 193 }, (_, i) => 'synth:x' + i) }), 'bad op');
    ticks(3700); f.reads = 0; ticks(100);
    eq('a page that is gone costs nothing', [f.reads, W.devSnap(ctx)].join(), '0,');
}
