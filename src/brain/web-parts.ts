/* The pages and clients of the web manager beside the Brain's own editor: clips, DR32 kits
 * and pads, RithmGen, sounds and notes from outside (the MCP), and the /preset page. Each is
 * a module with an op list, a tick and a piece of the snapshot; this is where
 * web-service.ts reaches them. */

import { CLIP_OPS, clipOp } from './web-clip.js';
import { NOTE_OPS, type NotesCtx, noteOp } from './web-notes.js';
import { KIT_OPS, type KitsCtx, kitOp, kitsReset, kitsSnap, kitsTick } from './web-kits.js';
import { PAD_OPS, type PadCtx, padOp, padReset, padSnap, padTick } from './web-pad.js';
import { GEN_OPS, type GenCtx, genOp, genReset, genSnap, genTick } from './web-gen.js';
import { MAKE_OPS, type MakeCtx, makeOp, makeReset, makeSnap, makeTick, mixSnap } from './web-make.js';
import { DEV_OPS, type DevCtx, devOp, devReset, devModules, devSnap, devTick, devTouch } from './web-dev.js';
import { OWN_OPS, type OwnCtx, ownForget, ownOp, ownReset, ownSnap } from './web-own.js';

/** What each needs from the app; a part whose ctx is missing refuses its ops. */
export interface PartsCtx {
    openId(): string;
    playing(): boolean;
    clipExists?(track: number, slot: number): boolean;     // open Set's session: slot holds a clip
    seq?(cmd: string): void;                               // engine command (clip ops)
    notes?: NotesCtx;                                      // the page's clip editor
    kits?: KitsCtx;                                        // DR32 kits into T1 (the /kits page)
    pad?: PadCtx;                                          // DR32's pad parameters (the /kits panel)
    gen?: GenCtx;                                          // RithmGen's controls (the /kits panel)
    make?: MakeCtx;                                        // sounds + notes from outside (the Movy MCP)
    dev?: DevCtx;                                          // tracks, devices and knobs (the /preset page)
    own?: OwnCtx;                                          // the user's own presets (same page)
}

export function partsReset(): void { kitsReset(); padReset(); genReset(); makeReset(); devReset(); ownReset(); }

/** Run one op of these parts: an error text, null when it went well, undefined when it is not theirs. */
export function partOp(ctx: PartsCtx, op: any): string | null | undefined {
    if (CLIP_OPS.includes(op.op)) return ctx.seq && ctx.clipExists ? clipOp({ ...ctx, seq: ctx.seq, clipExists: ctx.clipExists }, op) : 'unknown op';
    if (NOTE_OPS.includes(op.op)) return ctx.notes ? noteOp(ctx.notes, op) : 'unknown op';
    if (KIT_OPS.includes(op.op)) {
        const err = ctx.kits ? kitOp(ctx.kits, op) : 'unknown op';
        if (err === null && op.op === 'kitLoad') ownForget(op.track ?? 0, 'synth');
        return err;
    }
    if (PAD_OPS.includes(op.op)) return ctx.pad ? padOp(ctx.pad, op) : 'unknown op';
    if (GEN_OPS.includes(op.op)) return ctx.gen ? genOp(ctx.gen, op) : 'unknown op';
    if (DEV_OPS.includes(op.op)) return ctx.dev ? devOp(ctx.dev, op) : 'unknown op';
    if (OWN_OPS.includes(op.op)) return ctx.own ? ownOp(ctx.own, op) : 'unknown op';
    if (MAKE_OPS.includes(op.op)) {
        const err = ctx.make ? makeOp(ctx.make, op) : 'unknown op';
        if (err === null && op.op === 'soundLoad') { devTouch(op.track); ownForget(op.track, op.at ?? 'synth'); }
        return err;
    }
    return undefined;
}

export function partsTick(ctx: PartsCtx): void {
    if (ctx.kits) kitsTick(ctx.kits);
    if (ctx.pad) padTick(ctx.pad);
    if (ctx.gen) genTick(ctx.gen);
    if (ctx.make) makeTick(ctx.make);
    if (ctx.dev) devTick(ctx.dev);
}

/** Adds each part's piece to the snapshot; one no page is using adds nothing. */
export function partsSnap(ctx: PartsCtx, snap: any): void {
    snap.play = ctx.playing();                             // the pages ask before a Set changes under the music
    const kits = kitsSnap();
    if (kits) snap.kits = kits;
    const pad = padSnap();
    if (pad !== undefined) snap.pad = pad;
    const gen = genSnap();
    if (gen !== undefined) snap.gen = gen;
    const make = makeSnap();
    if (make) snap.make = make;
    if (ctx.make) snap.mix = mixSnap(ctx.make);
    const dev = ctx.dev && devSnap(ctx.dev);
    if (dev) { snap.dev = dev; if (ctx.own) snap.own = ownSnap(ctx.own, devModules()); }
}
