/* The /preset page (host/web/preset.html): the 16 tracks, the devices of the one it shows
 * and the values under its knobs. Runs on the UI's web tick, like web-gen.ts. Pure: the
 * Move is a ctx (web-dev-bind.ts builds the real one).
 *
 * THE PAGE DRAWS WITH THE MOVE'S OWN PAGE CODE (host/web/knobs.mjs), so what it needs is
 * what that code reads: each device's contract, and the values of the keys it asks for.
 * Neither goes in the snapshot. A contract is tens of KB and changes with the module, so it
 * is a document (0-3, one a slot) whose revision the snapshot gives; the values change
 * while a knob turns, so they are the live document, a few hundred bytes a time.
 *
 * COST: one bulk read every other web tick (10 a second), and nothing with no page open. */

export const DEV_OPS = ['devWatch', 'devSet', 'devClear', 'trackSelect', 'trackVol', 'trackStop', 'transportPlay', 'favSet', 'setOpen', 'setRename'];
export const DEV_SLOTS = ['midi_fx1', 'synth', 'fx1', 'fx2'];
export const DOC_LIVE = 4, DOC_MODULES = 5;      // host/web.h
const TRACKS = 16, CLIPS = 8;
const ACTIVE = 20 * 60 * 3;                      // no op for 3 min: the page is gone (it says so every minute)
const MAX_KEYS = 192, MAX_VALUE = 1024;
/* A bulk read runs on the AUDIO thread, and the host refuses one of more than 64 keys
 * (host/param_bulk.c): a look reads this many, in turns, the last ones to move in every look. */
const LOOK = 32, HOT = 8;
const CONTRACT_EVERY = 10;                       // web ticks between two contract looks (one slot each)

export interface Contract { hier: string | null; params: string | null; canvas: string }
export interface DevCtx {
    openId(): string;
    getMany(track: number, keys: string[]): (string | null)[];                        // one round trip
    contract(track: number, slot: string, mod: string): Contract;
    write(track: number, key: string, value: string, old: string | null): void;       // a knob turn: undoable
    clear(track: number, slot: string): void;                                         // undoable
    selected(): number;
    select(track: number): void;
    level(mix: string | null): [number, string];                                      // a track's `mix` value as fader 0..1 and dB
    setLevel(track: number, frac: number): string;                                    // undoable; the new `mix` value
    session(track: number): { exist: number; playing: number; queued: number };
    playing(): boolean;
    bpm(): number;
    seq(cmd: string): void;
    favs(): { [module: string]: string[] };
    favToggle(module: string, key: string): boolean;                                  // false = could not be saved
    modules(): object;                                                                // what is installed, by slot kind
    openSet(id: string, onBar: boolean): string | null;
    renameSet(id: string, name: string): string | null;                               // any Set of the library, open or not
    doc(n: number, json: string): boolean;
}

/* Which param names the loaded preset; every other module answers preset_name. */
const NAME_KEY: { [mod: string]: string } = { dr32: 'kit', jp8000: 'patch_name', 'po32-drum': 'kit_name' };

interface Track { m: string[]; p: string; v: [number, string] }
let active = 0, tick = 0, turn = 0, slotTurn = 0, watch = -1, keys: string[] = [], live = '';
interface Sent { t: number; mod: string; hier: string | null; params: string | null }
let tracks: (Track | null)[] = [], sent: (Sent | null)[] = [], revs: number[] = [], rev = 0;
let values: { [key: string]: string | null } = {}, hot: string[] = [], at = 0;

export function devReset(): void {
    active = tick = turn = slotTurn = 0; watch = -1; keys = []; live = '';
    tracks = Array(TRACKS).fill(null); sent = [null, null, null, null]; revs = [0, 0, 0, 0]; values = {}; hot = []; at = 0;
}
devReset();

const int = (v: unknown, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < hi;
const isKey = (k: unknown): k is string => typeof k === 'string' && /^(midi_fx1|synth|fx1|fx2):[\w:.-]{1,80}$/.test(k);

/** The devices, the preset name and the level of one track. */
function lookTrack(ctx: DevCtx, t: number): void {
    const was = tracks[t], name = NAME_KEY[was?.m[1] ?? ''] ?? 'preset_name';
    const r = ctx.getMany(t, [...DEV_SLOTS.map((s) => s + '_module'), 'synth:' + name, 'mix']);
    const m = r.slice(0, 4).map((x) => x || '');
    let p = r[4] ?? '';
    if (m[1] !== was?.m[1] && NAME_KEY[m[1]]) p = ctx.getMany(t, ['synth:' + NAME_KEY[m[1]]])[0] ?? '';
    if (m[1] === 'dr32') p = p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');
    tracks[t] = { m, p: m[1] ? p.trim() : '', v: ctx.level(r[5]) };
}

/** Publish one slot's contract when it is not the one the page has. */
function lookContract(ctx: DevCtx, n: number): void {
    const mod = tracks[watch]?.m[n] ?? '', slot = DEV_SLOTS[n];
    let c: Contract = { hier: '', params: '', canvas: '' };
    if (mod) {
        c = ctx.contract(watch, slot, mod);
        if (c.hier === null) return;                // still loading: a failed read is not a contract
    }
    /* Compared as read: building the document to compare it would cost more than the look. */
    const was = sent[n];
    if (was && was.t === watch && was.mod === mod && was.hier === c.hier && was.params === c.params) return;
    sent[n] = { t: watch, mod, hier: c.hier, params: c.params };
    if (ctx.doc(n, JSON.stringify({ t: watch, slot, mod, ...c }))) revs[n] = ++rev;
}

function read(ctx: DevCtx, part: string[]): void {
    const r = ctx.getMany(watch, part);
    part.forEach((k, i) => {
        const was = values[k], v = r[i] ?? null;
        if (v === was || (v === null && was)) return;               // a read that failed does not blank a knob
        if (was !== undefined && was !== null) hot = [k, ...hot.filter((x) => x !== k)].slice(0, HOT);
        values[k] = v;
    });
}
function lookValues(ctx: DevCtx): void {
    if (!keys.length) return;
    const part = hot.filter((k) => keys.includes(k));
    for (let n = 0; n < keys.length && part.length < LOOK; n++) {
        const k = keys[at = (at + 1) % keys.length];
        if (!part.includes(k)) part.push(k);
    }
    read(ctx, part);
    sendLive(ctx);
}
function sendLive(ctx: DevCtx): void {
    const text = JSON.stringify({ t: watch, v: values });
    if (text !== live) { live = text; ctx.doc(DOC_LIVE, text); }
}

/** The modules of the track the page shows. */
export const devModules = (): string[] => tracks[watch]?.m ?? [];
/** Look at a track next: a sound was just changed there. What it held stays shown until then. */
export function devTouch(track: number): void { if (active > 0) turn = track; }

function doWatch(ctx: DevCtx, op: any): string | null {
    if (!int(op.track, TRACKS) || !Array.isArray(op.keys) || !op.keys.every(isKey)) return 'bad op';
    const all: string[] = [...new Set<string>(op.add === true && op.track === watch ? [...keys, ...op.keys] : op.keys)];
    if (all.length > MAX_KEYS) return 'bad op';
    if (active <= 0) ctx.doc(DOC_MODULES, JSON.stringify(ctx.modules()));
    active = ACTIVE;
    if (op.track !== watch) {
        watch = op.track; sent = [null, null, null, null]; values = {}; hot = []; slotTurn = 0;
        lookTrack(ctx, watch);
        for (let n = 0; n < 4; n++) lookContract(ctx, n);       // all at once: this is the screen's first paint
    }
    keys = all;
    values = Object.fromEntries(keys.filter((k) => k in values).map((k) => [k, values[k]]));
    const fresh = keys.filter((k) => !(k in values));
    for (let i = 0; i < fresh.length; i += LOOK) read(ctx, fresh.slice(i, i + LOOK));
    sendLive(ctx);
    return null;
}

/** Run one op; an error text or null. */
export function devOp(ctx: DevCtx, op: any): string | null {
    if (op.op === 'devWatch') return doWatch(ctx, op);
    if (op.op === 'favSet') {
        if (typeof op.module !== 'string' || !/^[\w-]{1,60}$/.test(op.module) || typeof op.key !== 'string' || !/^\d*\|\d+\|.{1,120}$/.test(op.key) || typeof op.on !== 'boolean') return 'bad op';
        return (ctx.favs()[op.module] ?? []).includes(op.key) === op.on || ctx.favToggle(op.module, op.key) ? null : 'could not save the favourites';
    }
    if (op.op === 'setOpen') return typeof op.set === 'string' && op.set !== '' ? ctx.openSet(op.set, op.onBar === true) : 'bad op';
    if (op.op === 'setRename') {
        /* One line of the library's wire format, and what the Move's font can draw. */
        const name = typeof op.name === 'string' ? op.name.trim() : '';
        if (typeof op.set !== 'string' || op.set === '' || /\s/.test(op.set)) return 'bad op';
        return /^[\x20-\x7E]{1,48}$/.test(name) ? ctx.renameSet(op.set, name) : 'bad Set name';
    }
    if (typeof op.set !== 'string' || op.set === '' || op.set !== ctx.openId()) return 'that Set is not the one open on the Move';
    if (op.op === 'transportPlay') { if (!ctx.playing()) ctx.seq('play'); return null; }
    if (!int(op.track, TRACKS)) return 'track out of range';
    const t: number = op.track;
    if (op.op === 'trackSelect') { if (ctx.selected() !== t) ctx.select(t); return null; }
    if (op.op === 'trackStop') { ctx.seq('stoptrk ' + t); return null; }
    if (op.op === 'trackVol') {
        if (typeof op.v !== 'number' || !(op.v >= 0 && op.v <= 1)) return 'bad op';
        const v = ctx.level(ctx.setLevel(t, op.v)), row = tracks[t];
        if (row) tracks[t] = { ...row, v };
        return null;
    }
    if (op.op === 'devClear') {
        if (!DEV_SLOTS.includes(op.slot)) return 'bad op';
        ctx.clear(t, op.slot); devTouch(t);
        return null;
    }
    if (!isKey(op.key) || /:(module|state)$/.test(op.key) || typeof op.v !== 'string' || op.v.length > MAX_VALUE) return 'bad op';
    ctx.write(t, op.key, op.v, t === watch ? values[op.key] ?? null : null);
    if (t === watch && op.key in values) { values[op.key] = op.v; sendLive(ctx); }
    return null;
}

/** Once per web tick; costs nothing until a page watches. */
export function devTick(ctx: DevCtx): void {
    if (active <= 0) return;
    if (--active === 0) { devReset(); return; }
    tick++;
    if (tick % CONTRACT_EVERY === 0) { lookContract(ctx, slotTurn); slotTurn = (slotTurn + 1) % 4; return; }
    if (tick % 2) { lookValues(ctx); return; }
    /* The watched track every third look, so its own changes show in half a second. */
    const t = tick % 6 === 0 ? watch : turn;
    if (t === turn) turn = (turn + 1) % TRACKS;
    if (t === watch) lookWatched(ctx); else lookTrack(ctx, t);
}
function lookWatched(ctx: DevCtx): void {
    const was = tracks[watch]?.m.join();
    lookTrack(ctx, watch);
    const now = tracks[watch]!.m;
    if (was !== now.join()) for (let n = 0; n < 4; n++) if (was?.split(',')[n] !== now[n]) lookContract(ctx, n);
}

/** The snapshot's `dev`, undefined while no page watches. */
export function devSnap(ctx: DevCtx): object | undefined {
    if (active <= 0) return undefined;
    const clips = tracks.map((_t, i) => { const s = ctx.session(i); return [s.exist, s.playing, s.queued]; });
    return { sel: ctx.selected(), play: ctx.playing(), bpm: ctx.bpm(), tracks, clips, more: clips.flatMap(([e], i) => (e >>> CLIPS ? [i] : [])),
        w: { t: watch, rev: revs }, favs: ctx.favs() };
}
