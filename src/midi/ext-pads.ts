/* The drum pads of the track on MIDI IN channel 1, painted on an external
 * controller (the Maschine Mikro bridge, repo movy-maschine) — always that
 * track, whatever track or view the Move itself is showing.
 *
 * The controller says it is there: channel 16, CC 116, every couple of seconds.
 * Only then does anything here run or leave, so without one it costs nothing.
 * Movy answers with SysEx F0 7D 4D 50 <16 palette indices> F7, rack pad 1 first,
 * when a colour changes and every RESEND_MS in case a packet was lost. SysEx
 * because a DAW recording the same port would write CCs into its clips.
 *
 * Resting colours only: the controller hears each note over USB OUT and blinks
 * the pad itself, sooner than a colour could arrive. */

import { appState, padOwnerModel } from '../app/state.js';
import { nightAlt, nightColor } from '../app/night.js';
import { drumNoteOfPad, physPadOfDrumPad } from '../keyboard/drum-grid.js';
import { drumPadLedColor } from '../keyboard/leds.js';
import { feedbackLeds, feedbackTickNo, padLedColor, parsePadLeds } from '../keyboard/module-feedback.js';
import { padVoiceSilent } from '../mixer/pad-mutes.js';
import { platform } from '../platform/index.js';
import { trackColorDim } from '../seq/colors.js';
import { PAD_MIN } from '../seq/constants.js';
import { watchedTrack } from '../seq/watch.js';
import { trackForChannel } from '../track/midi-in.js';
import { portFor } from '../track/registry.js';

export const EXT_PADS_HELLO_CC = 116;
const PADS = 16;
const HELLO_MS = 5000;
const RESEND_MS = 2000;
const EVERY = 12;           // ticks between looks (~50 ms)
const READ_EVERY = 5;       // of those, one in five reads a module that is off screen (~4 a second)

let helloAt = -1e12;
let sentAt = -1e12;
let sent = '';
let tick = 0;
let leds: Uint8Array | null = null;     // the module's own colours, while its track is off screen
const silent: boolean[] = new Array(PADS).fill(false);  // the engine reports mutes for the watched track only

export function extPadsEvent(data: number[]): boolean {
    if (data[0] !== 0xBF || data[1] !== EXT_PADS_HELLO_CC) return false;
    helloAt = Date.now();
    return true;
}

function moduleLeds(track: number, model: NonNullable<ReturnType<typeof padOwnerModel>>): Uint8Array | null {
    const key = model.getFeedbackKeys()?.ledsKey;
    if (!key) return null;
    if (track === appState.activeTrack.index) leds = feedbackLeds(track);   // app/tick.ts is reading it
    else if (tick % (EVERY * READ_EVERY) === 0 || !leds) leds = parsePadLeds(portFor(track).getParam(model.getComponentKey() + ':' + key));
    return leds;
}

/** Palette index of each rack pad 1-16 at rest. */
export function extPadColors(track: number): number[] {
    const model = padOwnerModel(track), cfg = model?.getDrumConfig() ?? null;
    if (!model || !cfg) return new Array(PADS).fill(trackColorDim(track));
    const own = moduleLeds(track, model), selected = model.getDrumCurrentPhysPad();
    return Array.from({ length: PADS }, (_, i) => {
        if (i >= cfg.padCount) return 0;
        const phys = physPadOfDrumPad(i + 1, PAD_MIN, cfg);
        if (track === watchedTrack()) silent[i] = padVoiceSilent(drumNoteOfPad(i + 1, cfg));
        const c = own ? padLedColor(own[i], feedbackTickNo())
            : drumPadLedColor(phys, PAD_MIN, cfg, selected, track, false, silent[i]);
        return nightColor(c, nightAlt(phys)) & 0x7F;
    });
}

/** Once per UI tick. */
export function extPadsTick(): void {
    if (++tick % EVERY !== 0) return;
    const now = Date.now();
    if (now - helloAt > HELLO_MS) { sent = ''; leds = null; return; }
    const colors = extPadColors(Math.max(0, trackForChannel(1)));
    const key = colors.join();
    if (key === sent && now - sentAt < RESEND_MS) return;
    sent = key;
    sentAt = now;
    const bytes = [0xF0, 0x7D, 0x4D, 0x50, ...colors, 0xF7];    // 21 bytes = 7 whole USB packets
    const packets: number[] = [];
    for (let i = 0; i < bytes.length; i += 3) packets.push(i + 3 < bytes.length ? 0x24 : 0x27, bytes[i], bytes[i + 1], bytes[i + 2]);
    platform.externalSend(packets);
}
