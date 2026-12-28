/* The track menu: Shift + a track button. A list drawn like Settings
 * (flags-view.ts). Two rows: MIDI IN, the USB-A channel that plays the track
 * (track/midi-in.ts), on knob 1; USB OUT, the channel its notes leave on for a
 * computer (track/usb-out.ts), on knob 2. The jog turns the row last touched; a
 * jog click or Back closes. It opens for the pressed track WITHOUT switching to
 * it. */

import type { FlagsPageVM } from './flags-page-vm.js';
import { midiInLabel, saveMidiIn, stepTrackMidiIn, trackMidiIn } from '../track/midi-in.js';
import { saveUsbOut, stepTrackUsbOut, trackUsbOut, usbOutLabel } from '../track/usb-out.js';

const ROW_USB_OUT = 1;
const state = { track: -1, row: 0 };

export function trackMenuActive(): boolean {
    return state.track >= 0;
}

export function trackMenuTrack(): number {
    return state.track;
}

export function openTrackMenu(track: number): void {
    state.track = track;
    state.row = 0;
}

export function closeTrackMenu(): void {
    state.track = -1;
}

/** Knob 1 or 2 turns its row; the jog (no knob) the row last turned. Both are
 *  machine-level: every set, new or old, keeps the same channels. */
export function trackMenuKnob(dir: number, knob = state.row): void {
    if (state.track < 0 || dir === 0) return;
    state.row = knob;
    if (knob === ROW_USB_OUT) {
        stepTrackUsbOut(state.track, dir);
        saveUsbOut();
    } else {
        stepTrackMidiIn(state.track, dir);
        saveMidiIn();
    }
}

export function buildTrackMenuVM(): FlagsPageVM {
    const t = state.track, usb = state.row === ROW_USB_OUT;
    return {
        rows: [
            { name: 'MIDI IN T' + (t + 1), value: midiInLabel(trackMidiIn(t)), selected: !usb },
            { name: 'USB OUT T' + (t + 1), value: usbOutLabel(trackUsbOut(t)), selected: usb },
        ],
        selected: state.row,
        hint: usb ? 'Knob 2: channel its notes go out on to a computer.'
                  : 'Knob 1: USB channel. SEL: selected track.',
    };
}

export function resetTrackMenu(): void {
    closeTrackMenu();
}
