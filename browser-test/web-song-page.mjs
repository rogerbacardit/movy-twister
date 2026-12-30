/* browser-test/web-song-page.mjs — the SONG page (host/web/index.html) in a real browser, against
 * a Move made of the real web-service.ts and fake files: renaming a Set, and the automatic song
 * of a Set that has none, and deleting clips. Not part of `npm test`: it needs a Chromium.
 *
 *   node build/browser.mjs && node browser-test/web-song-page.mjs [screenshot folder]
 *
 * BROWSER = its binary (default: Brave). It gets a throwaway profile. */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BROWSER = process.env.BROWSER || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const PAGE = new URL('../host/web/index.html', import.meta.url);
const shots = process.argv[2];
const M = await import('../dist/esm/brain/model.js');
const S = await import('../dist/esm/brain/web-service.js');

/* ---- the Move ---- */
const clip = (track, slot, len) => ({ track, slot, len, notes: [] });
const sets = [
    { id: 'u1', name: 'Velvet Echo', clips: 3, data: [clip(0, 0, 32), clip(1, 0, 16), clip(2, 0, 32)] },
    { id: 'u2', name: 'Paper Moon', clips: 1, data: [clip(0, 1, 128)] },
    { id: 'u3', name: 'With song', clips: 2, data: [clip(0, 0, 16), clip(0, 1, 16)] },
];
const path = (id) => '/s/' + id + '/ui-state.json';
const files = { [path('u3')]: JSON.stringify({ brain: M.brainSerialize({ v: 1, intro: -1, songs: [M.newSong('SONG 1', [0, 1])] }) }) };
const ops = [], log = [], opened = [], cmds = [];
let open = M.emptyBrain(), snap = '{}', streams = [], playing = false;
let setlists = { active: 'sl1', lists: [{ id: 'sl1', name: 'TOUR', songs: [{ uuid: 'u2', name: 'Paper Moon' }] }] };
const ctx = {
    popOp: () => ops.shift() ?? null,
    publish: (json) => { snap = json; for (const s of streams) s.write('event: rev\ndata: 1\n\n'); return true; },
    io: { readFile: (p) => files[p] ?? null, writeFile: (p, c) => { files[p] = c; return true; }, ensureDir: () => true },
    openId: () => 'u1', setIds: () => sets.map((s) => s.id), uiStatePath: path,
    openBrain: () => open, applyOpen: (b) => { open = b; }, editing: () => false, playing: () => playing,
    clipExists: (t, sl) => sets[0].data.some((c) => c.track === t && c.slot === sl),
    /* like the engine: gone at once, in the Set's file two seconds later */
    seq: (c) => { cmds.push(c); const m = /^clipdelat (\d+) (\d+)$/.exec(c); if (m) setTimeout(() => { sets[0].data = sets[0].data.filter((k) => !(k.track === +m[1] && k.slot === +m[2])); }, 2000); },
    setlists: () => setlists, setSetlists: (s) => { setlists = s; return true; },
    dev: {
        openId: () => 'u1', playing: () => playing, getMany: (t, ks) => ks.map(() => null), favs: () => ({}),
        openSet: (id) => { opened.push(id); return null; },
        renameSet: (id, name) => { const s = sets.find((x) => x.id === id); if (!s) return 'no such Set'; s.name = name; return null; },
    },
};
setInterval(() => S.webServiceTick(ctx), 50).unref();
const server = http.createServer((q, r) => {
    const json = (o) => { r.setHeader('Content-Type', 'application/json'); r.end(typeof o === 'string' ? o : JSON.stringify(o)); };
    if (q.url === '/') { r.setHeader('Content-Type', 'text/html; charset=utf-8'); return r.end(readFileSync(PAGE)); }
    if (q.url === '/api/state') return json(snap);
    if (q.url === '/api/library') return json({ current: 'u1', sets: sets.map(({ data, ...s }) => s) });
    if (q.url.startsWith('/api/set/')) return json({ bpm: 12000, clips: sets.find((s) => s.id === q.url.slice(9))?.data ?? [], chains: [] });
    if (q.url === '/api/events') { r.writeHead(200, { 'Content-Type': 'text/event-stream' }); r.write(':\n\n'); streams.push(r); return; }
    if (q.url === '/api/op') { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { ops.push(b); log.push(JSON.parse(b)); r.statusCode = 202; json({ ok: true }); }); return; }
    r.statusCode = 404; r.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

/* ---- the browser ---- */
const profile = mkdtempSync(join(tmpdir(), 'movy-web-'));
const br = spawn(BROWSER, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
process.on('exit', () => br.kill());
const wsUrl = await new Promise((res, rej) => { let b = ''; br.stderr.on('data', (d) => { b += d; const m = /ws:\/\/\S+/.exec(b); if (m) res(m[0]); }); setTimeout(() => rej(new Error('no browser')), 20000).unref(); });
const port = new URL(wsUrl).port;
const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let n = 0; const wait = new Map(), errors = [];
ws.onmessage = (m) => { const o = JSON.parse(m.data); if (o.id) { wait.get(o.id)?.(o.result ?? o); wait.delete(o.id); } else if (o.method === 'Runtime.exceptionThrown') errors.push(o.params.exceptionDetails.exception?.description ?? o.params.exceptionDetails.text); };
const cdp = (method, params = {}) => new Promise((r) => { wait.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const ev = async (e) => { const r = await cdp('Runtime.evaluate', { expression: e, returnByValue: true }); if (r.exceptionDetails) throw new Error(e + ': ' + r.exceptionDetails.exception?.description); return r.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const eq = (label, a, b) => { const g = JSON.stringify(a) === JSON.stringify(b); if (!g) fails++; console.log(`  ${g ? '✓' : '✗'} ${label}` + (g ? '' : `\n      got  ${JSON.stringify(a)}\n      want ${JSON.stringify(b)}`)); };
const until = async (label, e, want) => { let v; for (let i = 0; i < 60; i++) { v = await ev(e); if (JSON.stringify(v) === JSON.stringify(want)) break; await sleep(50); } eq(label, v, want); };
const click = async (sel, count = 1) => {
    const p = await ev(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
    for (let c = 1; c <= count; c++) { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: c }); await sleep(60); }
};
const key = async (k) => { const code = { Enter: 13, Escape: 27 }[k]; for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code }); };
const shot = async (name) => { if (shots) writeFileSync(join(shots, name + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

const title = `document.querySelector('#songh').firstChild?.textContent`, pill = `document.querySelector('.cpill')?.textContent`;
const secs = `[...document.querySelectorAll('#tl .tseg')].map(d=>d.getAttribute('aria-label').replace(/ ·.*/,''))`;
const row = (id) => `#lib .row[data-id="${id}"]`;
try {
    await cdp('Runtime.enable'); await cdp('Page.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1024, deviceScaleFactor: 1, mobile: false });
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `sessionStorage.setItem('pin','1234')` });
    await cdp('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });

    console.log('\nautomatic song:');
    await until('the open Set, with no song, shows column 1', pill, 'AUTOMATIC SONG · COLUMN 1');
    await until('two bars of clips, twice', secs, ['Section 1 SCENE 1 ×2']);
    await shot('1-automatic');
    await sleep(300);
    eq('looking at it saves nothing', [log.length, open.songs.length], [0, 0]);
    await click('#addstep'); await sleep(700);
    eq('the first change saves it, with the change', open.songs[0]?.order.length, 2);
    eq('its first section is column 1, 4 bars', [open.songs[0]?.order[0], open.songs[0]?.stepBars[0]], [0, 4]);
    await until('and it is the Set\'s own from then on', pill, 'SET DEFAULT · VELVET ECHO');
    await click(row('u2'));
    await until('column 1 empty: the first with clips', pill, 'AUTOMATIC SONG · COLUMN 2');
    await until('eight bars of clip, once', secs, ['Section 1 SCENE 2 ×1']);
    await click('.pc[data-f="bpm"] .rb:last-child'); await click('.pc[data-f="bpm"] .rb:last-child'); await sleep(700);
    const s2 = JSON.parse(files[path('u2')]).brain.songs;
    eq('a closed Set: two quick changes, one song in its file', [s2.length, s2[0].order, s2[0].stepBars, s2[0].bpm], [1, [1], [8], 122]);
    await click(row('u3'));
    await until('a Set with a song is as before', pill, 'SET DEFAULT · WITH SONG');

    console.log('\nrename:');
    await click('#songh .rn');
    eq('✎ opens the name, case kept', await ev(`document.querySelector('#songh input')?.value`), 'With song');
    await shot('2-rename-title');
    await cdp('Input.insertText', { text: 'Canción del Mar' }); await key('Enter');
    await until('the title changes', title, 'CANCION DEL MAR');
    await sleep(1500);
    eq('and so does the library', [sets[2].name, await ev(title)], ['Cancion del Mar', 'CANCION DEL MAR']);
    await click(row('u3') + ' .nm', 2);
    eq('double-click in the list', await ev(`document.querySelector('#lib .row input')?.value`), 'Cancion del Mar');
    await shot('3-rename-list');
    await cdp('Input.insertText', { text: 'Nope' }); await key('Escape'); await sleep(200);
    eq('Esc leaves it as it was', [sets[2].name, await ev(`document.querySelector('#lib .row.sel .nm').textContent`)], ['Cancion del Mar', 'Cancion del Mar']);
    await click('#songh .rn'); await ev(`document.querySelector('#songh input').value='   '`); await key('Enter'); await sleep(200);
    eq('an empty name renames nothing', [log.filter((o) => o.op === 'setRename').length, await ev(title)], [1, 'CANCION DEL MAR']);
    await click('#songh .rn'); await sleep(400); ctx.publish(snap); await sleep(400);
    eq('news from the Move does not close the open name', await ev(`!!document.querySelector('#songh input')`), true);
    await key('Escape'); await sleep(200);
    eq('the list still opens Sets on a click', opened.includes('u2'), true);

    console.log('\ndelete a clip:');
    const cell = (t, sl) => `#grid .c.f[data-r="${t}"][data-t="${sl}"]`, there = (t, sl) => `!!document.querySelector(${JSON.stringify(cell(t, sl))})`;
    const tip = `document.querySelector('#tip').style.display`, dialog = `document.querySelector('#cfm').classList.contains('open')`;
    const at = (sel) => ev(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
    const hover = async (sel) => { const [x, y] = await at(sel); await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(80); };
    const news = async () => { open.songs[0].bpm = 100 + (open.songs[0].bpm + 1) % 50; await sleep(400); };          // any change on the Move
    await click(row('u1')); await sleep(300);
    await hover(cell(0, 0)); await news();
    eq('its preview stays open when news come from the Move', await ev(tip), 'block');
    await shot('4-delete-clip');
    await click('#tipx');
    eq('the bin asks first', [await ev(dialog), cmds.length], [true, 0]);
    await shot('5-delete-ask');
    await click('#cfYes');
    await until('the clip goes', there(0, 0), false);
    eq('with one command for the Move', cmds, ['clipdelat 0 0']);
    await sleep(1200); eq('and does not come back while the Move has not saved it', await ev(there(0, 0)), false);
    await sleep(4300); eq('nor afterwards; the others stay', [await ev(there(0, 0)), await ev(there(1, 0)), await ev(there(2, 0))], [false, true, true]);
    await ev(`document.querySelector(${JSON.stringify(cell(1, 0))}).focus()`); await news(); await key('Delete'); await sleep(100);
    eq('the Delete key works after news too', await ev(dialog), true);
    await key('Escape'); await sleep(100); eq('Esc deletes nothing', [await ev(dialog), cmds.length], [false, 1]);
    playing = true; await sleep(400);
    await hover(cell(1, 0)); await click('#tipx');
    eq('while it plays the page says why not', [await ev(dialog), /Press Stop on the Move/.test(await ev(`document.querySelector('#toasts').textContent`)), cmds.length], [false, true, 1]);
    playing = false; await sleep(400);
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    const tap = async (sel) => { const [x, y] = await at(sel); await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(400); };
    await tap(cell(2, 0)); eq('a finger opens the preview', await ev(tip), 'block');
    await tap('#tipx'); eq('and reaches the bin', await ev(dialog), true);
    await tap('#cfYes'); await until('the clip goes', there(2, 0), false);
    eq('no script errors', errors, []);
} finally { ws.close(); br.kill(); server.closeAllConnections(); server.close(); await sleep(500); rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
