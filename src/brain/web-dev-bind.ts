/* The real DevCtx for brain/web-dev.ts: the tracks' devices, the mixer and the clips. */

import { platform } from '../platform/index.js';
import { currentSetUuid } from '../seq/set-session.js';
import { wantSet, wantSetAtBar } from '../seq/set-source.js';
import { libSend, libState } from '../seq/sets-lib.js';
import { seqState } from '../seq/state.js';
import { seqCmd } from '../seq/engine.js';
import { appState } from '../app/state.js';
import { componentPort } from '../track/registry.js';
import { beginTrackSwitch, switchToTrack } from '../track/switch.js';
import { selectTrack } from '../track/focus.js';
import { swapModule } from '../browser/swap-module.js';
import { pageWriter } from '../renderer/schwung-page-io.js';
import { createPageHierarchy } from '../renderer/schwung-page-hierarchy.js';
import { moduleFilePath } from '../renderer/schwung-canvas.js';
import { formatDb, mixGestureKey, packMixValue, parseMixValue, readMix, writeMix } from '../mixer/mix-io.js';
import { fracToAmp, VOL_TOP_DB, volumeFrac } from '../mixer/db-ladder.js';
import { beginGesture } from '../undo/edit.js';
import { favs, favToggleSaved } from '../midi/ext-kits.js';
import { captureModuleState } from '../undo/module-dump.js';
import { recordPresetState } from '../undo/record.js';
import { beginEdit, endEdit, CLOSE } from '../undo/group.js';
import { extBaseForget } from '../midi/ext-param.js';
import { moduleReadKey } from '../chain/config.js';
import { parseFavorites, serializeFavorites, toggleFavorite, type FavStore } from '../model/kit-favorites.js';
import { seqToast } from '../seq/render.js';
import { safeRead, safeWrite } from './safe-file.js';
import type { DevCtx } from './web-dev.js';
import type { OwnCtx } from './web-own.js';

const MODULES = '/data/UserData/schwung/modules/';
const KINDS: [string, string][] = [['synth', 'sound_generators'], ['fx', 'audio_fx'], ['midi', 'midi_fx']];

function folders(dir: string): string[] {
    try { return (os.readdir(MODULES + dir)[0] ?? []).filter((n: string) => n[0] !== '.').sort(); } catch { return []; }
}

/* One contract reader a slot, kept while the slot holds the same module: it remembers the
 * text it last parsed, and a big module's (minijv, 39 KB) is looked at every two seconds. */
const readers: { [slot: string]: { at: string; raw(): string | null } } = {};
function hierarchyOf(t: number, slot: string, mod: string): string | null {
    const at = t + mod;
    if (readers[slot]?.at !== at) {
        const port = componentPort(t, slot), direct: any = { get: (k: string) => port.getParam(k), warm() {} };
        readers[slot] = { at, raw: createPageHierarchy(port, (k) => slot + ':' + k, direct, slot).raw };
    }
    return readers[slot].raw();
}

export const devCtx: DevCtx = {
    openId: currentSetUuid,
    getMany: (t, ks) => componentPort(t, 'synth').getMany(ks),
    contract: (t, slot, mod) => {
        const hier = hierarchyOf(t, slot, mod), params = componentPort(t, slot).getParam(slot + ':chain_params');
        const path = params?.includes('"custom:') ? moduleFilePath(mod, 'canvas.js') : null;     // cells the module draws itself
        const canvas = path ? platform.readFile(path) ?? '' : '';
        return { hier, params, canvas };
    },
    /* THE MOVE'S OWN WRITE DOOR (one turn = one undo), so a knob here is that knob there. */
    write: (t, key, v, old) => { pageWriter(componentPort(t, key.slice(0, key.indexOf(':'))), () => old)(key, v); appState.dirty = true; },
    clear: (t, slot) => { swapModule(t, slot, '', ''); appState.dirty = true; },
    selected: () => appState.activeTrack.index,
    /* The clip grid stays up: choosing a track on the web must not take it from under the hands. */
    select: (t) => { if (seqState.sessionMode) { selectTrack(t); appState.dirty = true; } else switchToTrack(t, beginTrackSwitch()); },
    level: (mix) => { const g = parseMixValue(mix).gain; return [Math.round(volumeFrac(g) * 1000) / 1000, formatDb(g)]; },
    setLevel: (t, frac) => {
        const v = readMix(t), before = packMixValue(v), next = { ...v, gain: fracToAmp(frac, VOL_TOP_DB) };
        beginGesture(mixGestureKey(t, 'gain'), 'VOLUME', 'T' + (t + 1), false);
        writeMix(t, next, before);
        appState.dirty = true;
        return packMixValue(next);
    },
    session: (t) => seqState.session[t] ?? { exist: 0, playing: -1, queued: -1 },
    playing: () => seqState.playing,
    bpm: () => Math.round(seqState.bpmX100) / 100,
    seq: seqCmd,
    favs,
    favToggle: favToggleSaved,
    modules: () => Object.fromEntries(KINDS.map(([k, dir]) => [k, folders(dir)])),
    openSet: (id, onBar) => {
        if (!(libState()?.rows ?? []).some((r) => r.id === id)) return 'no such Set';
        if (id !== currentSetUuid()) (onBar && seqState.playing ? wantSetAtBar : wantSet)(id);
        return null;
    },
    renameSet: (id, name) => {
        const row = (libState()?.rows ?? []).find((r) => r.id === id);
        if (!row) return 'no such Set';
        if (name === row.name) return null;
        libSend('rename ' + id + ' ' + name);
        row.name = name;                     // the Move's own lists show it now; the engine's answer replaces this
        appState.dirty = true;
        return null;
    },
    doc: (n, json) => platform.webPublishDoc(n, json),
};

/* Schwung's folder of user presets, and the stars this page puts on them. The stars are not in
 * movy-favorites.json: the Move's favourites page jumps to an index of the module's own list,
 * which these do not have. */
const PRESETS = '/data/UserData/schwung/presets/', STARS = '/data/UserData/movy-own-favorites.json';
let stars: FavStore | null = null;

export const ownCtx: OwnCtx = {
    openId: currentSetUuid,
    moduleId: (t, slot) => String(componentPort(t, slot).getParam(moduleReadKey(slot)) || ''),
    state: captureModuleState,
    apply: (t, slot, state, name) => {
        beginEdit({ key: 'webpreset:' + t, verb: 'PRESET', target: 'T' + (t + 1), close: CLOSE.IMMEDIATE, seq: true });
        try { recordPresetState(t, slot); } finally { endEdit(); }
        componentPort(t, slot).setParam(slot + ':state', state);
        extBaseForget({ track: t, componentKey: slot });
        seqToast(('T' + (t + 1) + ' ' + name).slice(0, 26));
        appState.dirty = true;
    },
    list: (mod) => { try { return os.readdir(PRESETS + mod)[0] ?? []; } catch { return []; } },
    read: (mod, file) => platform.readFile(PRESETS + mod + '/' + file) ?? null,
    write: (mod, file, text) => { platform.ensureDir(PRESETS + mod); return platform.writeFile(PRESETS + mod + '/' + file, text) !== false; },
    remove: (mod, file) => os.remove(PRESETS + mod + '/' + file) === 0,
    favs: () => stars ?? (stars = parseFavorites(safeRead(STARS))),
    favToggle: (mod, name) => { stars = toggleFavorite(ownCtx.favs(), mod, name); return safeWrite(STARS, serializeFavorites(stars)); },
};
