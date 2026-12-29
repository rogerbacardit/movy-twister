/* KO FX from an external controller: channel 16, CC 102 + mode (0-13,
 * brain/kofx.ts KOFX_MODE_NAMES), value > 0 = held, 0 = released. Sent by the
 * Maschine Mikro bridge (repo movy-maschine) for its four pad-mode buttons.
 *
 * On the Live screen the Brain loads movy-kofx by itself. Anywhere else nothing
 * is loaded until the first press in a Set: a Set nobody plays effects on keeps
 * its four master slots. That first press sounds as soon as the module is in,
 * if the button is still down.
 *
 * CC 117 on the same channel is a touch strip: 0-127 is how far the effect that
 * sounds is pushed (STRIP). It holds where it was left until the effect is
 * released; the next press starts from the effect's own setting. */

import { brainEnabled } from '../brain/live.js';
import {
    KOFX_MODE_NAMES, KOFX_MODES, kofxBend, kofxEnter, kofxHeldSet, kofxMode, kofxOnChange, kofxPadDown, kofxPadUp,
    kofxState, kofxTick,
} from '../brain/kofx.js';
import { seqToast } from '../seq/render.js';
import { seqState } from '../seq/state.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';

export const EXT_FX_STATUS = 0xBF;
export const EXT_FX_CC = 102;
export const EXT_FX_STRIP_CC = 117;

/* Knobs a press from here has of its own (index: value); the Live pads keep the Set's. */
const EXT_FX_KNOBS: Record<number, Record<number, number>> = {
    0: { 0: 0.25 },         // LOOP 1/8: half a bar replays a repeating beat as itself
    4: { 7: 1 },            // PITCH: all of it, not a harmony over the dry sound
    7: { 0: 0 },            // QUANT: 6/8
    13: { 0: 0.2, 4: 0 },   // GATE: a steady 1/8 stutter
};
const press = (mode: number): boolean => kofxPadDown(mode, EXT_FX_KNOBS[mode]);

/* What the strip moves on each mode: knob index and its value at the left and right
 * ends. Right is always the stronger end. */
const STRIP: Record<number, readonly [number, number, number]> = {
    1: [0, 0.2, 1],     // STUTTER division: 1/8 up to 1/32
    2: [3, 0, 1],       // SCRATCH rate: a quarter to four strokes a beat
    3: [1, 0, 1],       // UNISON detune
    5: [0, 0.6, 0.05],  // REVERSE length: half a bar down to 1/16
    6: [1, 0, 1],       // RETRIG division: 1/4 up to 1/32
    7: [2, 1, 0.1],     // QUANT gate: open to choppy
    13: [0, 0, 1],      // GATE rate: 1/4 up to 1/32
};
/* LOOP: every loop in one sweep, from half a bar to a buzz (1/n notes). */
const LOOP_MODE = 0, LOOP_DIVS = [2, 4, 8, 12, 16, 24, 32, 48, 64, 128];
/* PITCH: two octaves down to two up in semitones; the middle of the strip is clean,
 * wide enough for a finger to find. */
const PITCH_MODE = 4, PITCH_REACH = 24, PITCH_REST = 0.08;

function strip(value: number): void {
    const mode = kofxMode(), at = value / 127;
    if (mode === LOOP_MODE) {
        kofxHeldSet('div', LOOP_DIVS[Math.min(LOOP_DIVS.length - 1, Math.floor(at * LOOP_DIVS.length))]);
    } else if (mode === PITCH_MODE) {
        const off = at * 2 - 1, far = Math.max(0, (Math.abs(off) - PITCH_REST) / (1 - PITCH_REST));
        kofxHeldSet('semi', Math.sign(off) * Math.round(far * PITCH_REACH) || 0);
    } else if (STRIP[mode]) {
        const [knob, left, right] = STRIP[mode];
        kofxBend(knob, left + (right - left) * at);
    }
}

let waiting = -1;       // mode pressed before the module was ready, still down
let loading = false;    // a press asked for the module; tick it until it settles

/** Consumes the message when it is an effect button. */
export function extFxEvent(data: number[]): boolean {
    if (data[0] === EXT_FX_STATUS && data[1] === EXT_FX_STRIP_CC) { strip(data[2] & 0x7F); return true; }
    const mode = data[1] - EXT_FX_CC;
    if (data[0] !== EXT_FX_STATUS || mode < 0 || mode >= KOFX_MODES) return false;
    if (data[2] === 0) {
        if (waiting === mode) waiting = -1;
        kofxPadUp(mode);
    } else if (press(mode)) {
        seqToast('KO ' + KOFX_MODE_NAMES[mode]);
    } else {
        waiting = mode;
        loading = true;
        kofxOnChange(markUiStateDirty);
        kofxEnter();
        seqToast('KO FX LOADING');
    }
    return true;
}

/** Once per UI tick. */
export function extFxTick(): void {
    if (!loading) return;
    if (!brainEnabled()) {      // else brainTick is already doing it
        const msg = kofxTick(seqState.chainPending);
        if (msg) seqToast(msg);
    }
    const s = kofxState();
    if (s === 'pending' || s === 'loading') return;
    loading = false;
    if (s === 'ready' && waiting >= 0 && press(waiting)) seqToast('KO ' + KOFX_MODE_NAMES[waiting]);
    waiting = -1;
}
