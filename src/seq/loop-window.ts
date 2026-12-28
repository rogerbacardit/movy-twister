/* The loop window's setters: resize it in whole bars, or slide it along the
 * clip. The gestures that reach them are loop-mode.ts's (steps, wheel) and
 * router.ts's (Loop + Left/Right). The engine owns the window and keeps the
 * playhead in time when it moves (Engine::loop_changed); these emit the command
 * and mirror it optimistically until the next status poll. */

import { NUM_STEP_BUTTONS } from './constants.js';
import { undoableEdit } from '../undo/edit.js';
import { trackLabel } from '../undo/label.js';
import { seqCmd } from './engine.js';
import { momentaryGesture } from './momentary.js';
import { seqHeaderAnnounce } from './render.js';
import { clipBars, loopStartBar, seqState } from './state.js';
import { watchedTrack } from './watch.js';

export const MAX_BARS = 16;

export function setLoopBars(startBar: number, endBar: number): void {
    const s = Math.max(0, Math.min(startBar, MAX_BARS - 1));
    const e = Math.max(s, Math.min(endBar, MAX_BARS - 1));
    setLoopWindow(s, (e - s + 1) * NUM_STEP_BUTTONS);
}

/** Can the window slide one bar towards `dir` (-1 left, +1 right)? */
export function loopCanMove(dir: number): boolean {
    if (seqState.lenSteps === 0) return false;
    const start = loopStartBar() + dir;
    return start >= 0 && start + clipBars() <= MAX_BARS;
}

/* Loop held + Left/Right: the same length, one bar over. Notes stay where they
 * are; only which bars play changes. */
export function moveLoop(dir: number): void {
    momentaryGesture(); // modifier use; release reverts, never latches
    if (loopCanMove(dir)) setLoopWindow(loopStartBar() + dir, seqState.lenSteps);
}

function setLoopWindow(startBar: number, lenStep: number): void {
    const t = watchedTrack();
    const startStep = startBar * NUM_STEP_BUTTONS;
    const endBar = startBar + Math.ceil(lenStep / NUM_STEP_BUTTONS) - 1;
    undoableEdit('SET LOOP', trackLabel(t), () => {
        seqCmd(`loop ${t} ${startStep} ${lenStep}`);
        // `loop` is a bar at least; a shorter LEN (Clip Params) is put back.
        if (lenStep < NUM_STEP_BUTTONS) seqCmd(`clen ${t} ${lenStep}`);
    });
    // Optimistic mirror.
    seqState.loopStart = startStep;
    seqState.lenSteps = lenStep;
    /* Keep the viewed bar inside the new window: a two-bar press or a wheel shrink
     * used to leave barOffset outside it, so the step row then edited a bar that
     * no longer plays. Clamping (rather than jumping to the start) keeps you as
     * near as possible to where you were looking. */
    seqState.barOffset = Math.max(startBar, Math.min(seqState.barOffset, endBar));
    seqHeaderAnnounce(startBar === endBar ? `Loop ${startBar + 1}` : `Loop ${startBar + 1}-${endBar + 1}`);
}
