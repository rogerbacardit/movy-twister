/* browser-test/web-clip-editor.mjs — the big clip editor (host/web/roll.mjs) in a real browser,
 * against the real web-service.ts and a fake engine whose file lags two seconds, like the
 * Move's. Not part of `npm test`: it needs a Chromium (web-page-kit.mjs).
 *
 *   node build/browser.mjs && node browser-test/web-clip-editor.mjs [screenshot folder] */
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { openBrowser } from './web-page-kit.mjs';
import { put, sortNotes } from '../host/web/roll-model.mjs';

const PAGE = new URL('../host/web/index.html', import.meta.url);
const ROLL = execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/gen-web-js.mjs', import.meta.url)), '-', 'roll']);
const M = await import('../dist/esm/brain/model.js');
const S = await import('../dist/esm/brain/web-service.js');

/* ---- the Move: `eng` = the engine's clips, `disk` = what its file says ---- */
const N = (tick, gate, pitch, vel = 100) => ({ tick, gate, pitch, vel, step: Math.floor(tick / 24) });
const riff = [0, 3, 6, 8, 11, 14].map((s, i) => N(s * 24 + (i % 2 ? 5 : 0), 30, [48, 51, 55, 58, 55, 51][i], 60 + i * 12));
let eng = [
    { track: 0, slot: 0, len: 16, loop: 0, notes: riff.map((n) => ({ ...n })) },
    { track: 2, slot: 1, len: 16, loop: 0, tr: -12, notes: [N(0, 24, 72)] },
];
const copy = () => JSON.stringify(eng);
let disk = copy(), refuse = false, open = M.emptyBrain(), snap = '{}', streams = [], openId = 'u1';
const ops = [], log = [], cmds = [], keysSeen = [];
const at = (t, s, make) => { let c = eng.find((k) => k.track === t && k.slot === s); if (!c && make) eng.push(c = { track: t, slot: s, len: 16, loop: 0, notes: [] }); return c; };
function engine(cmd) {
    cmds.push(cmd);
    const [v, ...a] = cmd.split(' '), [t, s, x, y, z, w] = a.map(Number), c = at(t, s, v !== 'nrem');
    if (v === 'nadd') { if (x >= c.len * 24) c.len = (Math.floor(x / 384) + 1) * 16; c.notes = put(c.notes, { tick: x, gate: y, pitch: z, vel: w }, c.len * 24); }
    if (v === 'nrem') c.notes = c.notes.filter((n) => n.tick !== x || n.pitch !== y);
    if (v === 'nlen') c.len = x;
    const now = copy(); setTimeout(() => { disk = now; }, 2000);
}
const inSet = (t, s) => sortNotes(at(t, s)?.notes ?? []).map((n) => [n.tick, n.gate, n.pitch, n.vel].join(':')).join(' ');
const ctx = {
    popOp: () => ops.shift() ?? null,
    publish: (json) => { snap = json; for (const s of streams) s.write('event: rev\ndata: 1\n\n'); return true; },
    io: { readFile: () => null, writeFile: () => true, ensureDir: () => true },
    openId: () => openId, setIds: () => ['u1', 'u2'], uiStatePath: (id) => '/s/' + id,
    openBrain: () => open, applyOpen: (b) => { open = b; }, editing: () => false, playing: () => false,
    clipExists: (t, s) => !!at(t, s), seq: (c) => cmds.push(c),
    notes: { openId: () => (refuse ? 'other' : openId), clipExists: (t, s) => !!at(t, s), gesture: (k, t, s, c) => { keysSeen.push(k); c.forEach(engine); } },
    setlists: () => ({ active: '', lists: [] }), setSetlists: () => true,
};
setInterval(() => S.webServiceTick(ctx), 50).unref();
const server = http.createServer((q, r) => {
    const json = (o) => { r.setHeader('Content-Type', 'application/json'); r.end(typeof o === 'string' ? o : JSON.stringify(o)); };
    if (q.url === '/') { r.setHeader('Content-Type', 'text/html; charset=utf-8'); return r.end(readFileSync(PAGE)); }
    if (q.url === '/roll.js') { r.setHeader('Content-Type', 'text/javascript'); return r.end(ROLL); }
    if (q.url === '/api/state') return json(snap);
    if (q.url === '/api/library') return json({ current: 'u1', sets: [{ id: 'u1', name: 'Velvet Echo', clips: 2 }, { id: 'u2', name: 'Closed', clips: 1 }] });
    if (q.url === '/api/set/u1') return json(`{"bpm":12000,"clips":${disk},"chains":[]}`);
    if (q.url === '/api/set/u2') return json({ bpm: 12000, clips: [{ track: 0, slot: 0, len: 16, loop: 0, notes: [N(0, 24, 60)] }], chains: [] });
    if (q.url === '/api/events') { r.writeHead(200, { 'Content-Type': 'text/event-stream' }); r.write(':\n\n'); streams.push(r); return; }
    if (q.url === '/api/op') { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { ops.push(b); log.push(b.length); r.statusCode = 202; json({ ok: true }); }); return; }
    r.statusCode = 404; r.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const { cdp, ev, eq, until, click, key, shot, sleep, errors, score, go, close } = await openBrowser(process.argv[2]);
const cell = (t, s) => `#grid .c[data-r="${t}"][data-t="${s}"]`, isOpen = `!!document.querySelector('#roll')`, B = (k) => `#roll [data-k="${k}"]`;
const status = `document.querySelectorAll('#roll .rl-ri')[1]?.textContent`, info = `document.querySelector('#roll .rl-ri')?.textContent`;
/* Where a tick and a pitch are on the glass, from the page's own geometry. */
const spot = (tick, pitch) => ev(`(()=>{const c=document.querySelector('${B('notes')}'),s=c.closest('.rl-sc'),r=c.getBoundingClientRect(),k=r.width/c.offsetWidth,w=parseFloat(c.parentNode.style.width),px=w/window.__total,rh=(parseFloat(c.parentNode.style.height)-22)/128;return [r.left+(${tick}*px-s.scrollLeft)*k,r.top+(22+(127-${pitch}+.45)*rh-s.scrollTop)*k]})()`);
const mouse = (type, [x, y], extra = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
const drag = async (a, b, extra) => { await mouse('mousePressed', a, extra); for (const f of [.3, .7, 1]) await mouse('mouseMoved', [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], extra); await mouse('mouseReleased', b, extra); await sleep(60); };
const tap = async (p) => { await mouse('mousePressed', p); await mouse('mouseReleased', p); await sleep(60); };
const press = async (k, code, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, modifiers }); await sleep(60); };
const reaches = async (label, t, s, want) => { for (let i = 0; i < 50 && inSet(t, s) !== want; i++) await sleep(50); eq(label, inSet(t, s), want); };
const base = inSet(0, 0), META = 4, SHIFT = 8;
try {
    await go(`http://127.0.0.1:${server.address().port}/`);
    await until('the page is up', `!!document.querySelector('${cell(0, 0)}.f')&&!!window.ROLL`, true); await sleep(700);
    await ev('window.__total=384');

    console.log('\nopen and draw:');
    await click(cell(0, 0));
    eq('a click on a clip opens it large', await ev(isOpen), true);
    await until('with its notes', info, '6 NOTES');
    await sleep(150); await shot('1-open');
    await tap(await spot(4 * 24 + 3, 60));
    await reaches('a click writes a note on the grid', 0, 0, sortNotes([...riff, N(96, 24, 60)]).map((n) => [n.tick, n.gate, n.pitch, n.vel].join(':')).join(' '));
    eq('with one command, and no other note rewritten', cmds, ['nadd 0 0 96 24 60 100']);
    await until('and it says so', status, 'SAVED');
    await drag(await spot(12 * 24 + 3, 60), await spot(14 * 24 + 3, 60));
    await until('dragging while writing makes it longer', info, '8 NOTES · 1 SELECTED'); await sleep(200);
    eq('…three steps', cmds.at(-1), 'nadd 0 0 288 72 60 100');

    console.log('\nmove, length, delete:');
    cmds.length = 0;
    await drag(await spot(3 * 24 + 5 + 8, 51), await spot(4 * 24 + 5 + 8, 53)); await sleep(250);
    eq('a move keeps the timing it was played with', cmds, ['nrem 0 0 77 51', 'nadd 0 0 101 30 53 72']);
    cmds.length = 0;
    await drag(await spot(96 + 23, 60), await spot(96 + 47, 60)); await sleep(250);
    eq('the right edge is the length', cmds, ['nadd 0 0 96 48 60 100']);
    cmds.length = 0;
    const p = await spot(96 + 10, 60); await tap(p); await tap(p); await sleep(250);
    eq('a double click deletes', cmds, ['nrem 0 0 96 60']);
    cmds.length = 0;
    const q = await spot(10 * 24 + 3, 62); await tap(q); await tap(q); await sleep(250);
    eq('but one on an empty place leaves the new note', cmds, ['nadd 0 0 240 24 62 100']);

    console.log('\nselection and keys:');
    cmds.length = 0;
    await drag(await spot(2, 45), await spot(383, 64), { modifiers: SHIFT });
    eq('Shift+drag selects', await ev(info), '8 NOTES · 8 SELECTED');
    await shot('2-selected');
    await press('ArrowUp', 38); await sleep(250);
    eq('↑ moves them all a semitone, in one operation', [cmds.filter((c) => c.startsWith('nrem')).length, cmds.filter((c) => c.startsWith('nadd')).length, new Set(keysSeen.slice(-1)).size], [8, 8, 1]);
    const before = inSet(0, 0);
    await press('Delete', 46); await reaches('Delete empties it', 0, 0, '');
    await press('z', 90, META); await reaches('Cmd+Z brings them back', 0, 0, before);
    for (let i = 0; i < 8; i++) await press('z', 90, META);
    await reaches('and on, to the clip as it was', 0, 0, base);
    eq('then there is nothing left to undo', await ev(`document.querySelector('${B('undo')}').disabled`), true);
    await press('z', 90, META | SHIFT); await sleep(250); eq('Shift+Cmd+Z goes forward again', inSet(0, 0).includes('96:24:60:100'), true);
    await press('z', 90, META); await reaches('…', 0, 0, base);

    console.log('\nvelocity, grid, length:');
    cmds.length = 0;
    const lane = await ev(`(()=>{const c=document.querySelector('${B('vel')}'),r=c.getBoundingClientRect();return [r.left,r.top,r.width/c.offsetWidth]})()`), vx = (await spot(144, 60))[0] + 1;
    await drag([vx, lane[1] + 60 * lane[2]], [vx, lane[1] + 8 * lane[2]]); await sleep(250);
    eq('the lane sets the velocity', cmds, ['nadd 0 0 144 30 55 127']);
    cmds.length = 0;
    await click(B('g32')); await tap(await spot(32 * 7 + 4, 66)); await sleep(250);
    eq('a triplet grid', cmds, ['nadd 0 0 224 32 66 127']);
    cmds.length = 0;
    await click(B('longer')); await sleep(250); eq('one bar more', cmds, ['nlen 0 0 32']);
    await ev('window.__total=768'); await click(B('fit')); await sleep(100);
    await tap(await spot(384 + 64 + 3, 70)); await sleep(250); eq('and notes in it', cmds.at(-1), 'nadd 0 0 448 32 70 127');
    await shot('3-longer');
    await click(B('shorter')); await sleep(250); eq('shorter again: the notes past the end are kept', [cmds.at(-1), inSet(0, 0).includes('448:32:70')], ['nlen 0 0 16', true]);

    console.log('\nclose, reopen, news:');
    const left = inSet(0, 0);
    await press('Escape', 27); eq('Esc closes', await ev(isOpen), false);
    await click(cell(0, 0)); await sleep(200);
    eq('reopened at once it shows the edits, not the old file (the one past the end is not counted)', await ev(info), '7 NOTES');
    await sleep(6500);
    eq('and nothing falls back later', [await ev(info), inSet(0, 0)], ['7 NOTES', left]);
    at(0, 0).notes.push(N(200, 24, 40)); disk = copy();
    await sleep(4600); eq('a note played on the Move appears', await ev(info), '8 NOTES');
    refuse = true; await click(B('g24')); await tap(await spot(20, 62)); await sleep(500);
    eq('a refused edit is said', [/NOT SAVED/.test(await ev(status)), /clipNotes/.test(await ev(`document.querySelector('#toasts').textContent`))], [true, true]);
    await sleep(2900); eq('and taken back', await ev(info), '8 NOTES'); refuse = false;
    await press('Escape', 27);

    console.log('\nempty slot, transpose, closed Set, play:');
    cmds.length = 0; await ev('window.__total=384');
    await click(cell(5, 3)); eq('an empty slot opens too', [await ev(isOpen), await ev(info)], [true, '0 NOTES']);
    await press('Escape', 27); await sleep(200); eq('and looking creates nothing', [cmds.length, !!at(5, 3)], [0, false]);
    await click(cell(5, 3)); await sleep(80); await tap(await spot(3, 60)); await reaches('its first note makes the clip', 5, 3, '0:24:60:100');
    await press('Escape', 27); await until('and the grid shows it', `!!document.querySelector('${cell(5, 3)}.f')`, true);
    await click(cell(2, 1)); await sleep(80); cmds.length = 0; await drag(await spot(8, 60), await spot(8, 62)); await sleep(250);
    eq('a transposed clip is shown as heard and sent as stored', cmds, ['nrem 2 1 0 72', 'nadd 2 1 0 24 74 100']);
    cmds.length = 0; await click(B('play')); await sleep(200); eq('no make ctx here: PLAY is refused, not lost', /clipLaunch/.test(await ev(`document.querySelector('#toasts').textContent`)), true);
    await click(B('del')); eq('DELETE CLIP asks first', [await ev(isOpen), await ev(`document.querySelector('#cfm').classList.contains('open')`)], [false, true]);
    await key('Escape');
    openId = 'u2'; await sleep(1500); await click(cell(0, 0)); await sleep(150); cmds.length = 0; await tap(await spot(3, 60)); await sleep(200);
    eq('a Set that is not open is view only', [await ev(`document.querySelector('#roll .rl-ro').hidden`), await ev(`document.querySelector('${B('play')}').disabled`), cmds.length], [false, true, 0]);
    await shot('4-view-only'); await press('Escape', 27); openId = 'u1'; await sleep(1500);

    console.log('\nbig clip, finger:');
    at(0, 0).notes = Array.from({ length: 300 }, (_, i) => N((i % 60) * 6, 5, 40 + Math.floor(i / 60) * 3)); disk = copy(); await sleep(300);
    await click(cell(0, 0)); await until('300 notes', info, '300 NOTES'); log.length = 0; cmds.length = 0;
    await press('a', 65, META); await press('ArrowUp', 38); for (let i = 0; i < 80 && cmds.length < 600; i++) await sleep(50);
    eq('moved in pieces that fit the post box', [cmds.length, log.length > 1, Math.max(...log) < 4095], [600, true, true]);
    const ms = await ev(`(()=>{const s=document.querySelector('#roll .rl-sc');const t=performance.now();return new Promise(r=>{let n=0;(function f(){s.scrollTop+=3;if(++n<30)requestAnimationFrame(f);else r((performance.now()-t)/30)})()})})()`);
    await press('Escape', 27); await sleep(5200);
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const finger = (type, ...pts) => cdp('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    await click(cell(5, 3)); await sleep(200); cmds.length = 0;
    const f = await spot(8 * 24 + 5, 62); await finger('touchStart', f); await finger('touchEnd'); await sleep(300);
    eq('a tap writes a note', cmds, ['nadd 5 3 192 24 62 100']);
    cmds.length = 0; const top = await ev(`document.querySelector('#roll .rl-sc').scrollTop`), g = await spot(4 * 24, 66);
    await finger('touchStart', g); await finger('touchStart', g, [g[0] + 90, g[1]]);
    for (const d of [20, 50, 80]) await finger('touchMove', [g[0], g[1] + d], [g[0] + 90, g[1] + d]);
    await finger('touchEnd'); await sleep(300); await shot('5-touch');
    eq('two fingers scroll and write nothing', [cmds.length, top - await ev(`document.querySelector('#roll .rl-sc').scrollTop`) > 40], [0, true]);
    eq('no script errors', errors, []);
    void ms;
} finally { server.closeAllConnections(); server.close(); await close(); }
console.log(score.fails ? `\n${score.fails} FAILED` : '\nALL PASSED');
process.exit(score.fails ? 1 : 0);
