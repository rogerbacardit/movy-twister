/* browser-test/logic/ext-fx.mjs — KO FX from an external controller
 * (midi/ext-fx.ts): channel 16, CC 102 + mode.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, ok, _log } from './harness.mjs';

export async function run() {
    _log('\nKO FX from an external controller (ch 16 CC 102+):');
    const K = await import('../../dist/esm/brain/kofx.js');
    const X = await import('../../dist/esm/midi/ext-fx.js');
    const L = await import('../../dist/esm/brain/live.js');
    const { onMidiMessageExternal } = await import('../../dist/esm/midi/external.js');
    const { seqState } = await import('../../dist/esm/seq/state.js');
    const saved = { set: globalThis.host_module_set_param, get: globalThis.host_module_get_param, bulk: globalThis.shadow_get_params, pending: seqState.chainPending };
    const { encodeBulk, decodeBulk } = await import('../../dist/esm/track/bulk.js');
    const mods = ['', '', '', ''];
    let writes = [];
    /* As app/tick.ts runs them: with the Brain on, its tick does the loading. */
    const ticks = () => { for (let i = 0; i < 100; i++) { L.brainTick(); X.extFxTick(); } };
    const brainOff = () => { for (let i = 0; i < 3 && L.brainEnabled(); i++) L.brainShortcut(); };
    const answer = (k) => { const m = k.match(/^mfx:fx(\d):module$/); return m ? mods[+m[1] - 1] : null; };
    globalThis.host_module_set_param = (k, v) => {
        writes.push(k + '=' + v);
        const m = k.match(/^mfx:fx(\d):module$/);
        if (m) mods[+m[1] - 1] = v;
        return true;
    };
    globalThis.host_module_get_param = answer;
    globalThis.shadow_get_params = (_a, _b, payload) => encodeBulk(decodeBulk(payload).map((k) => answer(k) ?? ''));
    try {
        brainOff();
        eq('the Brain is off', L.brainEnabled(), false);
        K.kofxReset(); K.kofxLoad(undefined);
        seqState.chainPending = 0;
        ticks();
        eq('a Set nobody plays effects on is left alone', writes.length, 0);

        onMidiMessageExternal([0xBF, 103, 127]);
        ticks();
        eq('the first press loads the module into the last free master slot', mods[3], 'movy-kofx');
        eq('and the button still down sounds once it is in', writes.slice(-2).join(' '), 'mfx:fx4:fx=1 mfx:fx4:active=1');

        writes = [];
        onMidiMessageExternal([0xBF, 103, 0]);
        eq('release returns to clean audio', writes.join(' '), 'mfx:fx4:active=0');

        writes = [];
        onMidiMessageExternal([0xBF, 107, 127]);
        eq('once loaded a press goes straight out, no tick needed', writes.join(' '), 'mfx:fx4:fx=5 mfx:fx4:active=1');
        onMidiMessageExternal([0xBF, 107, 0]);

        writes = [];
        onMidiMessageExternal([0xBF, 102, 127]);
        eq('LOOP from a button is an 1/8, its length set before it sounds', writes.join(' '), 'mfx:fx4:fx=0 mfx:fx4:k1=0.25 mfx:fx4:active=1');
        onMidiMessageExternal([0xBF, 102, 0]);
        writes = [];
        K.kofxPadDown(0); K.kofxPadUp(0);
        eq('and the Live pad gets the Set\'s own length back', writes[1], 'mfx:fx4:k1=0.5');
        writes = [];
        K.kofxPadDown(0); K.kofxPadUp(0);
        eq('once', writes.join(' '), 'mfx:fx4:fx=0 mfx:fx4:active=1 mfx:fx4:active=0');

        /* the touch strip */
        writes = [];
        onMidiMessageExternal([0xBF, 117, 127]);
        eq('strip with no effect held: nothing', writes.length, 0);
        const at = (cc, ...vals) => {
            onMidiMessageExternal([0xBF, cc, 127]); writes = [];
            for (const v of vals) onMidiMessageExternal([0xBF, 117, v]);
            const w = writes.join(' ').replaceAll('mfx:fx4:', '');
            onMidiMessageExternal([0xBF, cc, 0]);
            return w;
        };
        eq('LOOP: half a bar down to 1/128', at(102, 0, 64, 127), 'div=2 div=24 div=128');
        const divs = at(102, ...Array.from({ length: 128 }, (_, i) => i)).split(' ');
        eq('LOOP: every length is on the strip, in order', [...new Set(divs)].join(' '), 'div=2 div=4 div=8 div=12 div=16 div=24 div=32 div=48 div=64 div=128');
        eq('GATE: right is faster', at(115, 0, 127), 'k1=0 k1=1');
        eq('STUTTER: right is faster', at(103, 0, 127), 'k1=0.2 k1=1');
        eq('SCRATCH: right is faster', at(104, 0, 127), 'k4=0 k4=1');
        eq('PITCH: two octaves down, clean in the middle, two up', at(106, 0, 60, 64, 67, 127), 'semi=-24 semi=0 semi=0 semi=0 semi=24');
        writes = [];
        onMidiMessageExternal([0xBF, 106, 127]); onMidiMessageExternal([0xBF, 106, 0]);
        eq('PITCH from a button is all wet', writes.join(' ').replaceAll('mfx:fx4:', ''), 'fx=4 k8=1 active=1 active=0');
        writes = [];
        onMidiMessageExternal([0xBF, 115, 127]); onMidiMessageExternal([0xBF, 115, 0]);
        eq('GATE from a button is a steady 1/8', writes.join(' ').replaceAll('mfx:fx4:', ''), 'fx=13 k1=0.2 k5=0 active=1 active=0');
        writes = [];
        K.kofxPadDown(13); K.kofxPadUp(13);
        eq('and the Live pad has its own pattern back', writes.join(' ').replaceAll('mfx:fx4:', ''), 'fx=13 k1=0.3 k5=0.4 active=1 active=0');
        writes = [];
        K.kofxPadDown(1); K.kofxPadUp(1);
        eq('the next press starts from the Set\'s own value', writes[1], 'mfx:fx4:k1=' + K.kofxData().k[1][0]);
        eq('and the strip never wrote it into the Set', K.kofxData().k[1][0], 0.6);

        K.kofxLoad(undefined); mods.fill('');
        onMidiMessageExternal([0xBF, 102, 127]);
        onMidiMessageExternal([0xBF, 102, 0]);
        writes = [];
        ticks();
        ok('released before the module was in: it stays silent', !writes.includes('mfx:fx4:active=1'));

        eq('CC below the range is not ours', X.extFxEvent([0xBF, 101, 127]), false);
        eq('CC above the range is not ours', X.extFxEvent([0xBF, 116, 127]), false);
        eq('another channel is not ours', X.extFxEvent([0xB0, 102, 127]), false);

        _log('\npad colours for an external controller (ch 16 CC 116):');
        const P = await import('../../dist/esm/midi/ext-pads.js');
        const { appState } = await import('../../dist/esm/app/state.js');
        const out = [], realSend = globalThis.move_midi_external_send, realNow = Date.now, model = appState.trackModels[0], active = appState.activeTrack;
        let now = 1e9;
        globalThis.move_midi_external_send = (d) => { out.push([...d]); return true; };
        Date.now = () => now;
        const run = () => { for (let i = 0; i < 24; i++) P.extPadsTick(); };
        try {
            run();
            eq('nothing leaves until a controller says it is there', out.length, 0);
            onMidiMessageExternal([0xBF, 116, 127]);
            run();
            eq('one message, seven USB packets', out.map((d) => d.length).join(), '28');
            const bytes = out[0].filter((_, i) => i % 4 !== 0);
            eq('framed as SysEx 7D 4D 50', [...bytes.slice(0, 4), bytes[20]].join(), [0xF0, 0x7D, 0x4D, 0x50, 0xF7].join());
            ok('sixteen palette indices', bytes.slice(4, 20).every((b) => b >= 0 && b < 128));
            const before = P.extPadColors(0).join();
            appState.activeTrack = { ...active, index: 5 };
            eq('another track on screen: the same colours', P.extPadColors(0).join(), before);
            now += 2500; run();
            eq('repeated after a while in case one was lost', out.length, 2);
            now += 6000; run();
            eq('the controller is gone: it stops', out.length, 2);
        } finally {
            Date.now = realNow; globalThis.move_midi_external_send = realSend; appState.activeTrack = active; appState.trackModels[0] = model;
        }
    } finally {
        K.kofxReset();
        globalThis.host_module_set_param = saved.set;
        globalThis.host_module_get_param = saved.get;
        globalThis.shadow_get_params = saved.bulk;
        seqState.chainPending = saved.pending;
    }
}
