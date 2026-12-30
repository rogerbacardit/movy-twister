/* Loop Mode: the Loop button turns the step row into a bar selector and
 * gates the loop-length gestures (manual §11.5 / §12.1).
 *
 * - Tap Loop          → toggle Loop Mode (step buttons show bars).
 * - Two bars pressed  → set the loop window to [min, max] bars (works for
 *                       simultaneous presses and hold-first-then-second).
 * - Double-tap a bar  → 1-bar loop at that bar.
 * - Hold Loop + wheel → grow/shrink the loop by whole bars.
 * - Hold Loop + step N → the loop is N bars long, from its current start. The bar
 *                       gestures above are for the LATCHED view (tap Loop).
 * - Hold Loop + < / >    → slide the loop one bar (loop-window.ts).
 *
 * All of it works on a track whose module uses the step row itself (ChordGen's
 * roots): the row is bars while Loop is down or latched, and the module's again
 * after the next tap. Only a module that takes Loop too (Looper 606) keeps both.
 *
 * The engine owns the loop window; this module only emits `loop`/`dbl`
 * commands and the optimistic mirror is corrected by the next status poll. */

import { NUM_STEP_BUTTONS } from './constants.js';
import { appState } from '../app/state.js';
import { undoableEdit } from '../undo/edit.js';
import { trackLabel } from '../undo/label.js';
import { seqCmd } from './engine.js';
import { momentaryDown, momentaryGesture, momentaryUp } from './momentary.js';
import { seqHeaderAnnounce, seqToast } from './render.js';
import { MAX_BARS, setLoopBars } from './loop-window.js';
import { songLoopHold } from './song.js';
import { clipBars, loopStartBar, seqState } from './state.js';
import { watchedTrack } from './watch.js';
import { moduleOwnsLoopKnobs, moduleOwnsStepRow } from '../keyboard/module-input.js';

/* Wall-clock, not tick-counted: the device tick rate is not a stable constant
 * (63-205 Hz observed, and it moves with load), so a tick-based window silently
 * swung from 0.29s to 0.95s depending on how busy the UI was. Same reasoning as
 * momentary.ts's hold threshold. */
const DOUBLE_TAP_MS = 450;
const CC_LOOP_BTN = 58;

let held = false;          // Loop button currently down
let loopPrev = false;      // loopMode before the current press (tap/hold decision)
const heldBars = new Set<number>();
let lastTapBar = -1;
let lastTapMs = -DOUBLE_TAP_MS;

/* Loop button (CC 58): momentary. Down shows the loop bars; a clean tap latches
 * (or toggles back to Note if already in Loop); a hold or a wheel/bar gesture
 * while held reverts to the prior view on release (so Loop+wheel resize keeps
 * the bars visible and never permanently flips the mode).
 *
 * In Session view it is a PURE modifier — the key to the scene row (song.ts).
 * There are no bars to select there, so latching Loop Mode would only show up
 * later, in the view you went back to. */
export function loopButton(down: boolean): void {
    songLoopHold(down);
    if (down) {
        held = true;
        if (seqState.sessionMode) return;
        if (moduleOwnsLoop()) return;
        loopPrev = seqState.loopMode;
        momentaryDown(CC_LOOP_BTN, () => {
            seqState.loopMode = loopPrev;
            appState.dirty = true;   // erase the readout band on the way out
            seqHeaderAnnounce(loopPrev ? 'Loop' : 'Note');
        });
        seqState.loopMode = true;
        appState.dirty = true;   // the note view takes the screen
        seqHeaderAnnounce('Loop');
    } else {
        held = false;
        /* momentaryUp is keyed on the button, so a Session-view press — which
         * registers no momentary at all — simply finds nothing here. The
         * sessionMode guard is for the press that STARTED in Track view and is
         * released after a view change: there are no bars in front of the user
         * to toggle away from. */
        if (momentaryUp(CC_LOOP_BTN) === 'tap' && loopPrev && !seqState.sessionMode) {
            seqState.loopMode = false; // tap while already in Loop → back to Note
            appState.dirty = true;
            seqHeaderAnnounce('Note');
        }
    }
}

export function loopHeld(): boolean {
    return held;
}

/* A module that takes the steps AND Loop + knob (Looper 606) owns Loop: a pure
 * modifier there, the row is never bars. */
function moduleOwnsLoop(): boolean {
    return moduleOwnsStepRow() && moduleOwnsLoopKnobs();
}

/** The step row shows bars, whoever owns it otherwise: Loop is down or latched. */
export function stepRowIsBars(): boolean {
    return (held || seqState.loopMode) && !seqState.sessionMode && !moduleOwnsLoop();
}

/** Loop is down and it is Movy's: steps set the loop's length, < / > move it. */
export function loopLengthHeld(): boolean {
    return held && !seqState.sessionMode && !moduleOwnsLoop();
}

/* Wheel turn while Loop is held: resize the loop by whole bars from its
 * current start. Returns true if consumed. */
export function loopWheel(delta: number): boolean {
    /* Session view: Loop is the scene modifier and the bars are not on screen,
     * so a wheel turn under it must not silently resize a loop you cannot see —
     * and must not spend the shared momentary slot, which in Session view
     * belongs to the Note/Session peek. */
    if (!held || seqState.sessionMode) return false;
    momentaryGesture(); // resizing = modifier use; release reverts, never latches
    const start = loopStartBar();
    const bars = clipBars();
    const next = Math.max(1, Math.min(bars + (delta > 0 ? 1 : -1), MAX_BARS - start));
    setLoopBars(start, start + next - 1);
    return true;
}

/* Loop held + step N: the loop becomes N bars long from its current start
 * (setLoopBars stops it at bar 16). Track view only — the caller routes Session
 * view's row before this. */
export function loopLengthStep(button: number): void {
    momentaryGesture(); // modifier use; release reverts, never latches
    const start = loopStartBar();
    setLoopBars(start, start + button);
}

/* Step press in Loop Mode = bar selection. The *At variant takes the timestamp so
 * the double-tap window is testable without sleeping. */
export function loopStepOnAt(bar: number, nowMs: number): void {
    heldBars.add(bar);
    momentaryGesture(); // selecting/setting bars while Loop held = modifier use
    if (heldBars.size >= 2) {
        const bars = [...heldBars];
        setLoopBars(Math.min(...bars), Math.max(...bars));
        heldBars.clear();
        return;
    }
    if (bar === lastTapBar && nowMs - lastTapMs <= DOUBLE_TAP_MS) {
        setLoopBars(bar, bar);
    } else {
        seqState.barOffset = bar;   // single press selects the viewed bar
    }
    lastTapBar = bar;
    lastTapMs = nowMs;
}

export function loopStepOn(bar: number): void {
    loopStepOnAt(bar, Date.now());
}

export function loopStepOff(bar: number): void {
    heldBars.delete(bar);
}

/* Shift+Step 15: double the loop (notes + length). */
export function doubleLoop(): void {
    undoableEdit('DOUBLE LOOP', trackLabel(watchedTrack()),
        () => seqCmd('dbl ' + watchedTrack()));
    const bars = clipBars();
    if (loopStartBar() + bars * 2 <= MAX_BARS) {
        seqState.lenSteps = bars * 2 * NUM_STEP_BUTTONS; // optimistic
        seqToast('Loop doubled');
    }
}

export function resetLoopMode(): void {
    held = false;
    loopPrev = false;
    heldBars.clear();
    lastTapBar = -1;
    lastTapMs = -DOUBLE_TAP_MS;
}
