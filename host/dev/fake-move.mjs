/* A stand-in Move for the /preset page on the Mac (dev-ui.mjs and the page's tests): 16
 * tracks holding modules whose contracts are the real ones of Schwung's fleet capture, a
 * mixer, clips and a folder of own presets. Values are kept as the page writes them.
 * SCHWUNG= says where the schwung repo is (../schwung by default). */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FIX = resolve(ROOT, process.env.SCHWUNG || '../schwung', 'tests/fixtures');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const fleet = Object.fromEntries(json(FIX + '/module-contracts.json').modules.map((m) => [m.id, m]));
const dr = json(FIX + '/dr32/module.json').capabilities;
fleet.dr32 = { id: 'dr32', category: 'sound_generator', ui_hierarchy: dr.ui_hierarchy, chain_params: dr.chain_params };
const CATALOG = new Function(readFileSync(ROOT + '/host/web/catalog.js', 'utf8') + ';return CATALOG')();
const SLOTS = ['midi_fx1', 'synth', 'fx1', 'fx2'];

const START = [['rithmgen', 'dr32', '', ''], ['', 'moog', '', ''], ['', 'obxd', 'junologue-chorus', 'tapedelay'], ['superarp', 'hera', '4k-eq', 'dragonfly-hall'],
    ['', 'surge', 'midiverb', ''], ['', 'minijv', '', 'cloudseed'], ['', 'wurl', '', ''], ['', 'dexed', '', ''], ['', 'helm', '', ''], ['', 'plaits', '', ''], ['', 'forge', '', '']];
const dbFrac = (f) => (f <= 0 ? '-inf' : ((f - 0.75) * 48).toFixed(1));

export function fakeMove({ docs, sets, kits }) {
    let open = sets[0] || 'demo', sel = 0, playing = false, solo = -1;
    const mute = new Set([6]), level = Array.from({ length: 16 }, (_, i) => (i < 11 ? 0.75 - (i % 4) * 0.06 : 0.75));
    const mods = Array.from({ length: 16 }, (_, t) => [...(START[t] || ['', '', '', ''])]);
    const clips = Array.from({ length: 16 }, (_, t) => ({ exist: t < 11 ? [0b1111111, 0b11011, 0b111, 0b1011][t % 4] : 0, playing: -1, queued: -1 }));
    const vals = {}, files = { obxd: { 'Warm Pad.json': JSON.stringify({ name: 'Warm Pad', module: 'obxd', version: 1, state: { cutoff: 0.2 } }) } };
    let stars = {}, favs = { dr32: ['0|1|808 Kit'], obxd: ['|3|Bella Synthetica'], hera: ['|12|' + CATALOG.hera.p[0].runs.flatMap((r) => r[2])[12]] };
    const log = [];
    const at = (t, slot) => mods[t][SLOTS.indexOf(slot)];
    const first = (m, key) => {
        const p = (fleet[m]?.chain_params || []).find((x) => x.key === key);
        for (const l of CATALOG[m]?.p || []) if (l.key === key) return '0';
        if (!p) return null;
        if (p.default !== undefined) return String(p.default);
        if (p.options) return String(p.options[0]);
        return p.min !== undefined ? String(p.type === 'int' ? Math.round((p.min + p.max) / 2) : (p.min + p.max) / 2) : null;
    };
    const get = (t, full) => {
        const m = /^(\w+?)_module$/.exec(full);
        if (m) return at(t, m[1]);
        if (full === 'mix') return String(level[t]);
        const cut = full.indexOf(':'), slot = full.slice(0, cut), key = full.slice(cut + 1), mod = at(t, slot);
        if (!mod) return null;
        if (mod === 'dr32' && key.startsWith('kit')) return kits.get(key);
        for (const l of CATALOG[mod]?.p || []) if (l.name === key) { const i = +(vals[t + full.slice(0, cut + 1) + l.key] ?? 0); return l.runs.flatMap((r) => r[2])[i] ?? null; }
        return vals[t + full] ?? first(mod, key);
    };
    const set = (t, full, v) => { vals[t + full] = String(v); log.push([t, full, String(v)]); };
    const swap = (t, slot, id) => { mods[t][SLOTS.indexOf(slot)] = id; for (const k of Object.keys(vals)) if (k.startsWith(t + slot + ':')) delete vals[k]; };
    const seq = (cmd) => {
        log.push(cmd);
        const [c, a, b] = cmd.split(' '), t = +a, s = +b;
        if (c === 'launch') { playing = true; clips[t].queued = s; setTimeout(() => { if (clips[t].queued === s) { clips[t].playing = s; clips[t].queued = -1; } }, 500); }
        if (c === 'stoptrk') clips[t].playing = clips[t].queued = -1;
        if (c === 'play') playing = true;
        if (c === 'stop') playing = false;
        if (c === 'clipcopy') seq.from = clips[t].exist >> s & 1;
        if (c === 'clippaste' && seq.from) clips[t].exist |= 1 << s;
        if (c === 'clipdelat') clips[t].exist &= ~(1 << s);
    };
    const toggle = (store, m, k) => { const l = store[m] || []; return { ...store, [m]: l.includes(k) ? l.filter((x) => x !== k) : [...l, k] }; };
    const openId = () => open, clipExists = (t, s) => !!(clips[t].exist >> s & 1);
    return {
        log, get, openId, playing: () => playing, clipExists, seq,
        make: {
            openId, clipExists, seq, moduleId: (t, slot) => at(t, slot), hasModule: (id) => id in CATALOG, swap: (t, id, slot) => swap(t, slot, id), beforePreset() {},
            get: (t, k, slot) => get(t, slot + ':' + k), set: (t, k, v, slot) => set(t, slot + ':' + k, v), edit() {}, loaded() {},
            muted: (t) => mute.has(t), soloed: (t) => solo === t, toggleMute: (t) => { mute.has(t) ? mute.delete(t) : mute.add(t); }, toggleSolo: (t) => { solo = solo === t ? -1 : t; },
        },
        dev: {
            openId, seq, doc: docs, getMany: (t, ks) => ks.map((k) => (ks.length > 64 ? null : get(t, k))),      // host/param_bulk.c refuses more
            contract: (t, slot, mod) => ({ hier: fleet[mod]?.ui_hierarchy ? JSON.stringify(fleet[mod].ui_hierarchy) : '', params: JSON.stringify(fleet[mod]?.chain_params || []), canvas: '' }),
            write: set, clear: (t, slot) => swap(t, slot, ''), selected: () => sel, select: (t) => { sel = t; },
            level: (mix) => [Math.round(+mix * 1000) / 1000, dbFrac(+mix)], setLevel: (t, f) => { level[t] = f; return String(f); },
            session: (t) => clips[t], playing: () => playing, bpm: () => 124, favs: () => favs, favToggle: (m, k) => { favs = toggle(favs, m, k); return true; },
            modules: () => ({ synth: Object.keys(CATALOG).filter((i) => CATALOG[i].k === 'synth'), fx: Object.keys(CATALOG).filter((i) => CATALOG[i].k === 'fx'), midi: Object.keys(CATALOG).filter((i) => CATALOG[i].k === 'midi') }),
            openSet: (id) => { open = id; return null; },
        },
        own: {
            openId, moduleId: at, state: (t, slot) => (at(t, slot) ? JSON.stringify(Object.fromEntries(Object.entries(vals).filter(([k]) => k.startsWith(t + slot + ':')).map(([k, v]) => [k.slice(k.indexOf(':') + 1), v]))) : null),
            apply: (t, slot, state) => { for (const [k, v] of Object.entries(JSON.parse(state))) set(t, slot + ':' + k, v); },
            list: (m) => Object.keys(files[m] || {}), read: (m, f) => files[m]?.[f] ?? null, write: (m, f, x) => { (files[m] ||= {})[f] = x; return true; }, remove: (m, f) => delete files[m][f],
            favs: () => stars, favToggle: (m, n) => { stars = toggle(stars, m, n); return true; },
        },
    };
}
