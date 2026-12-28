/* USB AUDIO — the Settings row that picks what a computer on USB-C records from
 * this box: its microphone, or the main output (what the jack plays).
 *
 * The choice lives in the XMOS, not in software, and Move forgets it: every boot
 * is back on the microphone, and Move's own Settings page is out of reach while
 * Movy runs. So the choice is kept in prefs.json and sent again on every start.
 * Until the user makes one, nothing is sent and Move's own setting stands: MAIN
 * OUT mutes the built-in speaker (the XMOS does, against feedback).
 *
 * The two messages are the pair Move sends, captured on hardware
 * (schwung docs/SPI_PROTOCOL.md, "USB-C Audio-Out Source"): 37 12 bit 1 routes
 * the main mix to USB, 37 14 is the source itself. One without the other leaves
 * the microphone on, so they always travel together. */

import { platform } from '../platform/index.js';
import { readPrefUsbAudio, writePrefUsbAudio, type UsbAudio } from './prefs.js';

const HEADER = [0xF0, 0x00, 0x21, 0x1D, 0x01, 0x01, 0x37];
const KEY_ROUTE = 0x12, KEY_SOURCE = 0x14;

/** One XMOS audio message as USB-MIDI packets (cable 0). */
function packets(key: number, value: number): number[] {
    const msg = [...HEADER, key, value, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xF7];
    const out: number[] = [];
    for (let i = 0; i < msg.length; i += 3) {
        const left = msg.length - i;
        /* 4 = the SysEx goes on; 5, 6, 7 = it ends here with 1, 2, 3 bytes. */
        out.push(left > 3 ? 0x04 : 0x04 + left, msg[i], msg[i + 1] ?? 0, msg[i + 2] ?? 0);
    }
    return out;
}

/* Read once: every redraw of the row would otherwise hit the file. */
let choice: UsbAudio | null | undefined;

function current(): UsbAudio | null {
    if (choice === undefined) choice = readPrefUsbAudio();
    return choice;
}

function send(v: UsbAudio): void {
    const main = v === 'main';
    /* One call: the host queues it whole, so the pair reaches the XMOS together. */
    platform.surfaceSend([...packets(KEY_ROUTE, main ? 0x02 : 0x00), ...packets(KEY_SOURCE, main ? 0x01 : 0x00)]);
}

/** On every start: the hardware may have been reset since. */
export function pushUsbAudio(): void {
    const v = current();
    if (v) send(v);
}

/** Knob turn on the row: left is MIC, right is MAIN OUT. Sent even when it is
 *  already the choice, so a turn also repairs a box that lost it. */
export function usbAudioTurn(delta: number): void {
    if (delta === 0) return;
    const v: UsbAudio = delta > 0 ? 'main' : 'mic';
    if (v !== current()) writePrefUsbAudio(v);
    choice = v;
    send(v);
}

export function usbAudioLabel(): string {
    const v = current();
    return v === 'main' ? 'MAIN OUT' : v === 'mic' ? 'MIC' : 'AS MOVE';
}

export function resetUsbAudio(): void {
    choice = undefined;
}
