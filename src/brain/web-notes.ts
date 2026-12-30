/* The web op that edits the NOTES of a clip of the open Set (plans/web-manager/api-v2.md):
 * the page's big clip editor. It says which notes come and go, by exact tick and pitch, so
 * a recorded clip keeps its timing and everything the page does not show (probability,
 * automation, the clip's own settings). The engine verbs behind it neither select nor
 * launch the clip, so it is allowed while the music plays. Pure: the Move is a ctx. */

export const NOTE_OPS = ['clipNotes'];
export const MAX_EDITS = 256;
const TRACKS = 16, SLOTS = 32, STEPS = 256, TICKS = STEPS * 24;

export interface NotesCtx {
    openId(): string;
    clipExists(track: number, slot: number): boolean;
    /* One undoable group; the same `key` again soon after joins it. */
    gesture(key: string, track: number, slot: number, cmds: string[]): void;
}

const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** `edits` = ['a', tick, gate, pitch, vel] puts a note, ['d', tick, pitch] takes one away; `len` = the
 *  clip's length in steps; `g` names the gesture. An error text, or null; nothing is sent unless all is valid. */
export function noteOp(ctx: NotesCtx, op: any): string | null {
    if (typeof op.set !== 'string' || op.set === '') return 'bad op';
    if (op.set !== ctx.openId()) return 'open this Set on the Move to edit its clips';
    if (!int(op.track, 0, TRACKS - 1)) return 'track out of range';
    if (!int(op.slot, 0, SLOTS - 1)) return 'slot out of range';
    if (op.len !== undefined && !int(op.len, 1, STEPS)) return 'steps out of range';
    if (op.g !== undefined && (typeof op.g !== 'string' || !/^[a-z0-9]{1,16}$/.test(op.g))) return 'bad op';
    const edits = op.edits ?? [], at = op.track + ' ' + op.slot;
    if (!Array.isArray(edits) || edits.length > MAX_EDITS || (edits.length === 0 && op.len === undefined)) return 'bad edits';
    const cmds: string[] = op.len === undefined ? [] : ['nlen ' + at + ' ' + op.len];
    let adds = op.len !== undefined;
    for (const e of edits) {
        if (!Array.isArray(e) || !int(e[1], 0, TICKS - 1)) return 'bad edit';
        if (e[0] === 'd' && int(e[2], 0, 127)) cmds.push(`nrem ${at} ${e[1]} ${e[2]}`);
        else if (e[0] === 'a' && int(e[2], 1, TICKS) && int(e[3], 0, 127) && int(e[4], 1, 127)) {
            cmds.push(`nadd ${at} ${e[1]} ${e[2]} ${e[3]} ${e[4]}`);
            adds = true;
        } else return 'bad edit';
    }
    if (!adds && !ctx.clipExists(op.track, op.slot)) return 'no clip there';
    ctx.gesture('webclip:' + op.track + ':' + op.slot + ':' + (op.g ?? ''), op.track, op.slot, cmds);
    return null;
}
