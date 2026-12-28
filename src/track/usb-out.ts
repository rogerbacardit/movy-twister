/* A track's USB OUT: the MIDI channel its notes leave on for a computer over
 * USB-C (1-16), or OFF. What leaves is what the synth is given, after the
 * track's MIDI FX, so every arpeggiator and chord module has it without asking
 * (engine usb_out.rs).
 *
 * On by default, each track on its own number, so a recording splits into
 * sixteen tracks by itself.
 *
 * Machine-level, in prefs.json, for MIDI IN's reason (track/midi-in.ts): it
 * describes the computer on the other end, which listens to the same channels
 * whatever Set is open — new or old. */

import { TRACK_COUNT } from './ref.js';
import { readPrefUsbOut, writePrefUsbOut } from '../seq/prefs.js';

export const USB_OUT_OFF = 0;
export const USB_OUT_MAX = 16;

const own = (track: number): number => track + 1;
const usbOut: number[] = Array.from({ length: TRACK_COUNT }, (_, t) => own(t));
let loaded = false;
let pushed = '';

function load(): void {
    if (loaded) return;
    loaded = true;
    restoreUsbOut(readPrefUsbOut());
}

export function trackUsbOut(track: number): number {
    load();
    return usbOut[track] ?? USB_OUT_OFF;
}

/** One knob detent: OFF, 1, 2 … 16, stopping at the ends. */
export function stepTrackUsbOut(track: number, dir: number): void {
    load();
    if (track < 0 || track >= TRACK_COUNT) return;
    usbOut[track] = Math.max(USB_OUT_OFF, Math.min(USB_OUT_MAX, usbOut[track] + (dir > 0 ? 1 : -1)));
}

/** Persist the current channels (a menu turn). */
export function saveUsbOut(): void {
    load();
    writePrefUsbOut(usbOut);
}

export function usbOutLabel(ch: number): string {
    return ch === USB_OUT_OFF ? 'OFF' : 'CH ' + ch;
}

/** Tolerant, per track: anything that is not a channel is the track's own. */
export function restoreUsbOut(v: unknown): void {
    for (let t = 0; t < TRACK_COUNT; t++) {
        const c: unknown = Array.isArray(v) ? v[t] : undefined;
        usbOut[t] = typeof c === 'number' && c >= USB_OUT_OFF && c <= USB_OUT_MAX ? c | 0 : own(t);
    }
}

/** Pushed by comparison every tick, as ext-route.ts does. */
export function syncUsbOut(send: (key: string, value: string) => void): void {
    load();
    const next = usbOut.join(',');
    if (next === pushed) return;
    pushed = next;
    send('usbmap', next);
}

/** A re-dlopened engine has no map; forget what the last one was told. */
export function resetUsbOutPush(): void {
    pushed = '';
}

/** Defaults in memory, prefs unread (tests). */
export function resetUsbOut(): void {
    loaded = true;
    pushed = '';
    restoreUsbOut(null);
}
