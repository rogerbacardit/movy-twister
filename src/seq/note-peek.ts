/* The note view for a moment, without Loop mode: what Capture just wrote.
 *
 * On most tracks the step row answers that by itself. Where the row is the
 * module's own (ChordGen's roots) nothing on the device did, so Capture brings
 * the note view up for PEEK_MS. The row stays the module's meanwhile, and any
 * control that wants the screen back takes it: a knob, the jog, a button. Pads,
 * steps and Play leave it up, so the take can be heard while it is looked at. */

import { appState } from '../app/state.js';
import { CC_PLAY, NUM_STEP_BUTTONS, PAD_MAX, PAD_MIN, STEP_NOTE_BASE } from './constants.js';

export const PEEK_MS = 5000;

let until = -1;          // wall clock; -1 = not showing

export function notePeek(nowMs: number = Date.now()): void {
    until = nowMs + PEEK_MS;
    appState.dirty = true;
}

export function notePeekActive(): boolean { return until >= 0; }

export function notePeekEnd(): void {
    if (until < 0) return;
    until = -1;
    appState.dirty = true;   // give the page under it its screen back
}

/** Per tick: the peek runs out. */
export function notePeekTick(nowMs: number = Date.now()): void {
    if (until >= 0 && nowMs >= until) notePeekEnd();
}

/** Every MIDI message, before it is handled. A press that is not a pad, a step
 *  or Play ends the peek and still does what it does. */
export function notePeekInput(data: number[]): void {
    if (until < 0 || !(data[2] > 0)) return;
    const type = data[0] & 0xF0, d1 = data[1];
    if (type === 0xB0) { if (d1 !== CC_PLAY) notePeekEnd(); return; }
    if (type !== 0x90) return;
    if (d1 >= PAD_MIN && d1 <= PAD_MAX) return;
    if (d1 >= STEP_NOTE_BASE && d1 < STEP_NOTE_BASE + NUM_STEP_BUTTONS) return;
    notePeekEnd();
}
