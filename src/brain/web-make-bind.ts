/* The real MakeCtx for brain/web-make.ts: the tracks' synths and the engine. */

import { platform } from '../platform/index.js';
import { currentSetUuid } from '../seq/set-session.js';
import { seqState } from '../seq/state.js';
import { requestLabelSync, seqCmd } from '../seq/engine.js';
import { seqToast } from '../seq/render.js';
import { appState } from '../app/state.js';
import { componentPort } from '../track/registry.js';
import { moduleReadKey } from '../chain/config.js';
import { swapModule } from '../browser/swap-module.js';
import { extBaseForget } from '../midi/ext-param.js';
import { beginGesture, undoableEdit } from '../undo/edit.js';
import { beginEdit, endEdit, CLOSE } from '../undo/group.js';
import { recordPresetState } from '../undo/record.js';
import { clipTarget } from '../undo/label.js';
import { isMuted, isSoloed, toggleMute, toggleSolo } from '../mixer/track-mutes.js';
import type { MakeCtx } from './web-make.js';
import type { NotesCtx } from './web-notes.js';

const MODULES = '/data/UserData/schwung/modules/';
const DIR: { [at: string]: string } = { synth: 'sound_generators/', midi_fx1: 'midi_fx/', fx1: 'audio_fx/', fx2: 'audio_fx/' };

export const makeCtx: MakeCtx = {
    openId: currentSetUuid,
    clipExists: (t, s) => ((seqState.session[t]?.exist ?? 0) & (1 << s)) !== 0,
    moduleId: (t, at) => String(componentPort(t, at).getParam(moduleReadKey(at)) || ''),
    hasModule: (id, at) => !!platform.readFile(MODULES + DIR[at] + id + '/module.json'),
    swap: (t, id, at) => swapModule(t, at, id, id),
    beforePreset: (t, at) => {
        beginEdit({ key: 'webpreset:' + t, verb: 'PRESET', target: 'T' + (t + 1), close: CLOSE.IMMEDIATE, seq: true });
        try { recordPresetState(t, at); } finally { endEdit(); }
    },
    get: (t, k, at) => componentPort(t, at).getParam(at + ':' + k),
    set: (t, k, v, at) => { componentPort(t, at).setParam(at + ':' + k, v); },
    edit: (t, s, cmds) => {
        undoableEdit('WRITE CLIP', clipTarget(t, s), () => { for (const c of cmds) seqCmd(c); });
        requestLabelSync();
        seqToast('T' + (t + 1) + ' CLIP ' + (s + 1));
    },
    seq: seqCmd,
    muted: isMuted, soloed: isSoloed, toggleMute, toggleSolo,
    loaded: (t, name, at) => {
        extBaseForget({ track: t, componentKey: at });
        seqToast(('T' + (t + 1) + ' ' + name).slice(0, 26));
        appState.dirty = true;
    },
};

export const notesCtx: NotesCtx = {
    openId: makeCtx.openId, clipExists: makeCtx.clipExists,
    gesture: (key, t, s, cmds) => {
        beginGesture(key, 'EDIT CLIP', clipTarget(t, s));
        for (const c of cmds) seqCmd(c);
    },
};
