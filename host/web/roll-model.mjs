/* The note rules of the clip editor (roll.mjs). Pure: nothing here is changed in place.
 *
 * A note is {tick, gate, pitch, vel}, 24 ticks to a step. A window {lo, hi, pmin, pmax} is
 * where notes may be edited: lo <= tick < hi. A selection is a Set of keys. `put` is the
 * engine's own rule (seq-core clip.rs, put_note), so the page and the Move agree. */

export const key = (n) => n.tick * 128 + n.pitch;
export const sortNotes = (notes) => [...notes].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
export const snap = (tick, grid) => Math.floor(tick / grid) * grid;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Add a note: it ends where the next of its pitch starts, and cuts the one still sounding. */
export function put(notes, note, hi) {
    let end = hi;
    const out = [];
    for (const n of notes) {
        if (n.pitch !== note.pitch) { out.push(n); continue; }
        if (n.tick === note.tick) continue;                       // the same place: replaced
        if (n.tick > note.tick) end = Math.min(end, n.tick);
        out.push(n.tick < note.tick && n.tick + n.gate > note.tick ? { ...n, gate: note.tick - n.tick } : n);
    }
    out.push({ ...note, gate: clamp(note.gate, 1, Math.max(1, end - note.tick)) });
    return out;
}

const putAll = (notes, more, hi) => sortNotes(more).reduce((l, n) => put(l, n, hi), notes);

export const remove = (notes, sel) => notes.filter((n) => !sel.has(key(n)));

/** `['a', tick, gate, pitch, vel]` puts a note, `['d', tick, pitch]` takes one away. */
export const applyEdits = (notes, edits, hi) => edits.reduce((l, e) => (e[0] === 'd'
    ? l.filter((n) => n.tick !== e[1] || n.pitch !== e[2])
    : put(l, { tick: e[1], gate: e[2], pitch: e[3], vel: e[4] }, hi)), notes);

/** The edits that turn one clip into the other: removals first, nothing for what stays. */
export function diff(before, after) {
    const was = new Map(before.map((n) => [key(n), n])), is = new Set(after.map(key));
    const gone = sortNotes(was.values()).filter((n) => !is.has(key(n))).map((n) => ['d', n.tick, n.pitch]);
    const put = sortNotes(after).filter((n) => { const o = was.get(key(n)); return !o || o.gate !== n.gate || o.vel !== n.vel; });
    return [...gone, ...put.map((n) => ['a', n.tick, n.gate, n.pitch, n.vel])];
}

export function noteAt(notes, tick, pitch, win) {
    let best = null;
    for (const n of notes) {
        if (n.pitch !== pitch || tick < n.tick || tick >= n.tick + n.gate || n.tick < win.lo || n.tick >= win.hi) continue;
        if (!best || n.tick > best.tick) best = n;
    }
    return best;
}

/** Move the selected notes as one: the group stops at the edges, it is never squashed. */
export function move(notes, sel, dTick, dPitch, win) {
    const mine = notes.filter((n) => sel.has(key(n)));
    if (mine.length === 0) return { notes, sel: new Set() };
    const ticks = mine.map((n) => n.tick), ps = mine.map((n) => n.pitch);
    const dt = clamp(dTick, win.lo - Math.min(...ticks), Math.max(win.lo - Math.min(...ticks), win.hi - 1 - Math.max(...ticks)));
    const dp = clamp(dPitch, win.pmin - Math.min(...ps), Math.max(win.pmin - Math.min(...ps), win.pmax - Math.max(...ps)));
    const moved = mine.map((n) => ({ ...n, tick: n.tick + dt, pitch: n.pitch + dp }));
    return { notes: putAll(remove(notes, sel), moved, win.hi), sel: new Set(moved.map(key)) };
}

export function resize(notes, sel, dTick, minGate, win) {
    const mine = notes.filter((n) => sel.has(key(n))).map((n) => ({ ...n, gate: Math.max(minGate, n.gate + dTick) }));
    return putAll(remove(notes, sel), mine, win.hi);
}

export const setVel = (notes, keys, vel) => notes.map((n) => (keys.has(key(n)) ? { ...n, vel: clamp(vel, 1, 127) } : n));

export const inBox = (notes, t0, t1, p0, p1, win) => new Set(notes.filter((n) => n.tick >= win.lo && n.tick < win.hi
    && n.tick < Math.max(t0, t1) && n.tick + n.gate > Math.min(t0, t1)
    && n.pitch >= Math.min(p0, p1) && n.pitch <= Math.max(p0, p1)).map(key));

/** Undo steps, bounded; a new one drops what could be redone. */
export function history(first, max = 100) {
    let states = [first], i = 0;
    return {
        push(s) { states = [...states.slice(0, i + 1), s].slice(-max); i = states.length - 1; },
        undo: () => (i > 0 ? states[--i] : null),
        redo: () => (i < states.length - 1 ? states[++i] : null),
        canUndo: () => i > 0, canRedo: () => i < states.length - 1,
        now: () => states[i],
        reset(s) { states = [s]; i = 0; },
    };
}
