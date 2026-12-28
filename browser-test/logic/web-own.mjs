/* browser-test/logic/web-own.mjs — the user's own presets (brain/web-own.ts): nothing of the
 * user's is ever overwritten by accident. Run by browser-test/logic.mjs. */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-own (own presets of the /preset page):');
    const W = await import('../../dist/esm/brain/web-own.js');
    const old = JSON.stringify({ name: 'Warm/Pad', module: 'obxd', version: 1, state: { cutoff: 0.2 } });
    const f = { files: { obxd: { 'WarmPad.json': old, 'notes.txt': 'x', 'Bad.json': '{' } }, state: '{"cutoff":0.9}', favs: {}, applied: [], ok: true };
    const ctx = {
        openId: () => 'u1', moduleId: (t, s) => (t === 2 && s === 'synth' ? 'obxd' : ''), state: () => f.state, apply: (t, s, x, n) => f.applied.push([t, s, x, n]),
        list: (m) => Object.keys(f.files[m] || {}), read: (m, n) => f.files[m]?.[n] ?? null, write: (m, n, x) => { if (f.ok) (f.files[m] ||= {})[n] = x; return f.ok; }, remove: (m, n) => delete f.files[m][n],
        favs: () => f.favs, favToggle: (m, n) => { const l = f.favs[m] ||= []; l.includes(n) ? l.splice(l.indexOf(n), 1) : l.push(n); return true; },
    };
    const op = (name, n, o) => W.ownOp(ctx, { op: name, set: 'u1', track: 2, slot: 'synth', module: 'obxd', name: n, ...o });
    const snap = () => W.ownSnap(ctx, ['obxd', '']);
    W.ownReset();
    eq('names come from inside the file', snap().list.obxd.join(), 'Bad,Warm/Pad');
    eq('save', op('ownSave', 'Mine'), null);
    eq('in Schwung\'s format', f.files.obxd['Mine.json'], '{"name":"Mine","module":"obxd","version":1,"state":{"cutoff":0.9}}');
    eq('starred, and shown as loaded', [snap().favs.obxd.join(), snap().at['2synth'].name].join(), 'Mine,Mine');
    eq('a taken name is refused, in any case', op('ownSave', 'warm/pad'), 'that name already exists');
    eq('a new name whose file is taken gets another file', [op('ownSave', 'Warm\\Pad'), f.files.obxd['WarmPad.json'] === old, 'WarmPad 2.json' in f.files.obxd].join(), ',true,true');
    eq('a name cannot leave the folder', [op('ownSave', '../../x'), Object.keys(f.files.obxd).some((k) => k.includes('/') || k.startsWith('.'))].join(), ',false');
    const before = f.files.obxd['Mine.json']; f.state = null;
    eq('a state that cannot be read never replaces a preset', [op('ownOver', 'Mine') !== null, f.files.obxd['Mine.json'] === before].join(), 'true,true');
    f.state = '{"cutoff":0.1}'; f.ok = false; eq('a full disk is said', op('ownOver', 'Mine'), 'could not save the preset'); f.ok = true;
    eq('overwrite', [op('ownOver', 'Mine'), JSON.parse(f.files.obxd['Mine.json']).state.cutoff].join(), ',0.1');
    eq('only own ones', op('ownOver', 'Factory'), 'no such preset');
    eq('load', [op('ownLoad', 'Warm/Pad'), JSON.stringify(f.applied.at(-1))].join(), ',[2,"synth","{\\"cutoff\\":0.2}","Warm/Pad"]');
    eq('a broken file is said, and nothing is sent', [op('ownLoad', 'Bad'), f.applied.length].join(), 'that preset cannot be read,1');
    W.ownForget(2, 'synth'); eq('another sound: no longer loaded', snap().at['2synth'], undefined);
    op('ownLoad', 'Mine'); eq('delete takes its star and its mark', [op('ownDel', 'Mine'), 'Mine.json' in f.files.obxd, snap().favs.obxd.includes('Mine'), snap().at['2synth']].join(), ',false,false,');
    eq('the slot changed meanwhile / another Set', [op('ownLoad', 'Warm/Pad', { module: 'hera' }), op('ownLoad', 'Warm/Pad', { set: 'u2' })].join('|'), 'the slot holds another module now|that Set is not the one open on the Move');
}
