/* The user's own presets on the /preset page: save the sound of a slot under a name, load
 * it back, overwrite or delete it. Files and format are Schwung's
 * (shadow_ui_presets.mjs): presets/<module>/<name>.json holding the module's opaque state,
 * so each side sees what the other saved. Pure: files and params are a ctx.
 *
 * A state that could not be READ is never written: it would replace a good preset with
 * nothing. A module that keeps no state cannot have presets, and says so. */

export const OWN_OPS = ['ownSave', 'ownOver', 'ownLoad', 'ownDel', 'ownFav'];
const SLOTS = ['midi_fx1', 'synth', 'fx1', 'fx2'], VERSION = 1;

export interface OwnCtx {
    openId(): string;
    moduleId(track: number, slot: string): string;
    state(track: number, slot: string): string | null;            // null = the read failed, or it has none
    apply(track: number, slot: string, state: string, name: string): void;     // undoable
    list(mod: string): string[];                                  // file names
    read(mod: string, file: string): string | null;
    write(mod: string, file: string, text: string): boolean;
    remove(mod: string, file: string): boolean;
    favs(): { [mod: string]: string[] };                          // starred names: not the Move's own favourites
    favToggle(mod: string, name: string): boolean;
}

interface Own { name: string; file: string }
let lists: { [mod: string]: Own[] } = {}, at: { [slot: string]: { mod: string; name: string } } = {};
export function ownReset(): void { lists = {}; at = {}; }
/** Another sound was put in a slot: it no longer holds one of these. */
export function ownForget(track: number, slot: string): void { delete at[track + slot]; }

const low = (s: string): string => s.toLowerCase();
export function ownList(ctx: OwnCtx, mod: string): Own[] {
    if (!lists[mod]) {
        lists[mod] = ctx.list(mod).filter((f) => f.endsWith('.json')).map((file) => {
            const m = (ctx.read(mod, file) ?? '').match(/"name"\s*:\s*"((?:[^"\\]|\\.)+)"/);
            let name = file.slice(0, -5);
            if (m) try { name = JSON.parse('"' + m[1] + '"'); } catch { /* the file's own name */ }
            return { name, file };
        }).sort((a, b) => (low(a.name) < low(b.name) ? -1 : 1));
    }
    return lists[mod];
}

function save(ctx: OwnCtx, t: number, slot: string, mod: string, name: string, file: string): string | null {
    const raw = ctx.state(t, slot);
    if (!raw) return 'this module does not give its state: nothing was saved';
    let state: unknown = raw;
    try { state = JSON.parse(raw); } catch { /* an opaque text state is kept as it is */ }
    if (!ctx.write(mod, file, JSON.stringify({ name, module: mod, version: VERSION, state }))) return 'could not save the preset';
    delete lists[mod];
    at[t + slot] = { mod, name };
    return null;
}

/** Run one op; an error text or null. */
export function ownOp(ctx: OwnCtx, op: any): string | null {
    if (typeof op.set !== 'string' || op.set === '' || op.set !== ctx.openId()) return 'that Set is not the one open on the Move';
    if (typeof op.track !== 'number' || !Number.isInteger(op.track) || op.track < 0 || op.track > 15 || !SLOTS.includes(op.slot)) return 'bad op';
    const name = typeof op.name === 'string' ? op.name.trim() : '';
    if (!name || name.length > 40 || /[\x00-\x1f]/.test(name)) return 'bad name';
    const t: number = op.track, slot: string = op.slot, mod = ctx.moduleId(t, slot);
    if (!mod || mod !== op.module) return 'the slot holds another module now';
    const list = ownList(ctx, mod), mine = list.find((p) => p.name === name);
    if (op.op === 'ownSave') {
        if (list.some((p) => low(p.name) === low(name))) return 'that name already exists';
        const stem = name.replace(/[/\\]/g, '').replace(/^\.+/, '').trim() || 'Preset';
        let file = stem + '.json';
        for (let n = 2; list.some((p) => low(p.file) === low(file)); n++) file = stem + ' ' + n + '.json';
        return save(ctx, t, slot, mod, name, file) ?? (ctx.favToggle(mod, name) ? null : 'saved, but the star could not be');
    }
    if (!mine) return 'no such preset';
    if (op.op === 'ownOver') return save(ctx, t, slot, mod, name, mine.file);
    if (op.op === 'ownFav') return (ctx.favs()[mod] ?? []).includes(name) === (op.on === true) || ctx.favToggle(mod, name) ? null : 'could not save the favourites';
    if (op.op === 'ownDel') {
        if (!ctx.remove(mod, mine.file)) return 'could not delete the preset';
        delete lists[mod];
        for (const k of Object.keys(at)) if (at[k].mod === mod && at[k].name === name) delete at[k];
        if ((ctx.favs()[mod] ?? []).includes(name)) ctx.favToggle(mod, name);
        return null;
    }
    let state: unknown;
    try { state = JSON.parse(ctx.read(mod, mine.file) ?? '').state; } catch { return 'that preset cannot be read'; }
    if (state === undefined || state === null) return 'that preset cannot be read';
    ctx.apply(t, slot, typeof state === 'string' ? state : JSON.stringify(state), name);
    at[t + slot] = { mod, name };
    return null;
}

/** The snapshot's `own`: the presets of the modules of one track, the stars and what is loaded. */
export function ownSnap(ctx: OwnCtx, mods: string[]): object {
    const list: { [mod: string]: string[] } = {}, favs: { [mod: string]: string[] } = {};
    for (const m of mods) if (m) { list[m] = ownList(ctx, m).map((p) => p.name); favs[m] = ctx.favs()[m] ?? []; }
    return { list, favs, at };
}
