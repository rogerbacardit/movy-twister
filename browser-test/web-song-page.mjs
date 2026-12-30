/* browser-test/web-song-page.mjs — the SONG page (host/web/index.html) in a real browser, against
 * a Move made of the real web-service.ts and fake files: renaming a Set, and the automatic song
 * of a Set that has none, and deleting clips. Not part of `npm test`: it needs a Chromium.
 *
 *   node build/browser.mjs && node browser-test/web-song-page.mjs [screenshot folder]
 *
 * The browser is web-page-kit.mjs. */
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { openBrowser } from './web-page-kit.mjs';

const PAGE = new URL('../host/web/index.html', import.meta.url);
const ROLL = execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/gen-web-js.mjs', import.meta.url)), '-', 'roll']);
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
    if (q.url === '/roll.js') { r.setHeader('Content-Type', 'text/javascript'); return r.end(ROLL); }
    r.statusCode = 404; r.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const { cdp, ev, eq, until, click, key, shot, at, sleep, errors, score, go, close } = await openBrowser(shots);

const title = `document.querySelector('#songh').firstChild?.textContent`, pill = `document.querySelector('.cpill')?.textContent`;
const secs = `[...document.querySelectorAll('#tl .tseg')].map(d=>d.getAttribute('aria-label').replace(/ ·.*/,''))`;
const row = (id) => `#lib .row[data-id="${id}"]`;
try {
    await go(`http://127.0.0.1:${server.address().port}/`);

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
    await tap(cell(2, 0)); eq('a finger opens the editor, not the preview', [await ev(`!!document.querySelector('#roll')`), await ev(tip)], [true, 'none']);
    await tap('#roll [data-k=del]'); eq('and its DELETE CLIP asks', [await ev(`!!document.querySelector('#roll')`), await ev(dialog)], [false, true]);
    await tap('#cfYes'); await until('the clip goes', there(2, 0), false);
    eq('no script errors', errors, []);
} finally { server.closeAllConnections(); server.close(); await close(); }
const fails = score.fails;
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
