/* browser-test/logic/web-knobs.mjs — the knobs of the /preset page (host/web/knobs.mjs) are
 * the Move's: over every module of Schwung's fleet capture, the page the browser bundle draws
 * is compared pixel by pixel with the one movy draws, and a tap on a two-valued control swaps
 * it. The bundle runs in its own vm context: it owns a `fill_rect` of its own.
 * Run by browser-test/logic.mjs. */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { eq, ok, _log } from './harness.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FLEET = resolve(ROOT, process.env.SCHWUNG || '../schwung', 'tests/fixtures/module-contracts.json');

function answer(m) {
    const by = Object.fromEntries((m.chain_params || []).map((p) => [p.key, p])), vals = {};
    const hier = m.ui_hierarchy ? JSON.stringify(m.ui_hierarchy) : null, params = JSON.stringify(m.chain_params || []);
    const first = (p) => (p.default !== undefined ? String(p.default) : p.options ? String(p.options[0]) : p.min !== undefined ? String(p.type === 'int' ? Math.round((p.min + p.max) / 2) : (p.min + p.max) / 2) : null);
    return {
        vals,
        get: (full) => {
            if (full === 'synth_module') return m.id;
            const k = full.slice(full.indexOf(':') + 1);
            if (k === 'ui_hierarchy') return hier;
            if (k === 'chain_params') return params;
            return vals[k] ?? (by[k] ? first(by[k]) : null);
        },
        set: (full, v) => { vals[full.slice(full.indexOf(':') + 1)] = String(v); return true; },
    };
}

export async function run() {
    _log('\nweb-knobs (the /preset page draws the Move\'s own cells):');
    const code = execFileSync('node', [ROOT + '/scripts/gen-web-js.mjs'], { encoding: 'utf8', env: process.env, maxBuffer: 1 << 24 });
    const box = vm.createContext({ console, performance, setTimeout, clearTimeout });
    vm.runInContext(code + ';globalThis.KNOBS = KNOBS;', box);
    const KNOBS = box.KNOBS, fleet = JSON.parse(readFileSync(FLEET, 'utf8')).modules;
    const { createSchwungPage } = await import('../../dist/esm/renderer/schwung-page.js');

    const { createPageHierarchy } = await import('../../dist/esm/renderer/schwung-page-hierarchy.js');

    const mine = new Uint8Array(128 * 64), was = globalThis.fill_rect;
    const fill = (x, y, w, h, c) => { for (let j = Math.max(0, y | 0); j < Math.min(64, y + h); j++) for (let i = Math.max(0, x | 0); i < Math.min(128, x + w); i++) mine[j * 128 + i] = c ? 1 : 0; };
    let pages = 0, mods = 0, pairs = 0;
    const differ = [], stuck = [], loose = [], wait = (x, n) => { for (let i = 0; i < n; i++) x.tick(); };
    /* The page is sent the contract as movy reads it (web-dev-bind.ts), its own additions included. */
    const device = (a, port) => {
        const hier = createPageHierarchy(port, (k) => 'synth:' + k, { get: a.get, warm() {} }, 'synth').raw();
        const d = KNOBS.createDevice('synth', { get: (k) => (k === 'synth:ui_hierarchy' ? hier : a.get(k)), set: a.set });
        d.load(0); d.tick(400); d.regate(); d.tick(100);
        return d;
    };
    const compare = (m, a, port, state) => {
        const d = device(a, port), p = createSchwungPage(port);
        p.reload();
        for (let i = 0; i < 720 && !p.ready; i++) p.tick();
        wait(p, 100);
        /* The pad in hand: the page asks the module, movy was told by the press. */
        const rack = Object.values(m.ui_hierarchy?.levels || {}).find((l) => l.child_index_param);
        if (rack) { p.focusVoice(Number(a.get('synth:' + rack.child_index_param)) - (rack.child_index_base ?? 0) + 1); wait(p, 100); }
        for (const { name, at } of d.pages()) {
            d.goTo(at); d.tick(40);
            /* The jog, not goToPage: that returns to the page a section remembers. */
            for (let n = 0; n < 90 && p.pageIndex !== at; n++) p.changePage(p.pageIndex < at ? 1 : -1);
            wait(p, 40);
            mine.fill(0); globalThis.fill_rect = fill;
            p.render('');
            d.paint();
            const web = d.frame();
            pages++;
            if (mine.some((v, i) => v !== web[i])) differ.push(m.id + '/' + name + state);
        }
        /* The page puts cells where they fit: what it is told to keep together must be all of it. */
        for (const page of d.layout()) {
            d.goTo(page.at); d.paint();
            const keys = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => d.cell(i)?.key).filter(Boolean), told = page.units.flatMap((u) => u.keys);
            if (keys.join() !== told.join() || page.units.some((u) => (u.i & 3) + u.n > 4)) loose.push(m.id + '/' + page.name);
            for (const u of page.units) {
                const w = u.n * KNOBS.CELL_W, img = new Uint8ClampedArray(w * KNOBS.CELL_H * 4), x0 = (u.i & 3) * 32, y0 = KNOBS.ROW_Y[u.i >> 2];
                d.copy(img, u.i, u.n, [1, 2, 3]);
                for (let y = 0; y < KNOBS.CELL_H; y++) for (let x = 0; x < w; x++) if ((y0 + y < 57 && d.frame()[(y0 + y) * 128 + x0 + x] ? 255 : 0) !== img[(y * w + x) * 4 + 3]) { loose.push(m.id + '/' + page.name + ' copy'); x = w; y = 99; }
            }
        }
        return d.pages().length;
    };
    const tapAll = (m, d) => {
        const done = new Set();
        for (const { name } of d.pages()) {
            const at = d.pages().find((x) => x.name === name)?.at;
            if (at === undefined) continue;                 // a tap before this one hid the page
            d.goTo(at); d.tick(20);
            const find = (key) => [0, 1, 2, 3, 4, 5, 6, 7].find((i) => d.cell(i)?.key === key);
            for (const c of [0, 1, 2, 3, 4, 5, 6, 7].map((i) => d.cell(i)).filter((x) => x?.flips && !done.has(x.key))) {
                done.add(c.key);
                const tap = () => { const i = find(c.key); if (i === undefined) return null; d.click(i); d.tick(20); const j = find(c.key); return j === undefined ? null : d.cell(j).value; };
                const v = [tap(), tap(), tap()];            // the first leaves a value the capture may not have
                if (v.includes(null)) continue;             // it gates its own cell away
                pairs++;
                if (v[0] === v[1] || v[2] !== v[0]) stuck.push(m.id + ':' + c.key);
            }
        }
    };
    try {
        for (const m of fleet) {
            const a = answer(m), port = { bulkReads: false, getParam: a.get, setParam: a.set };
            if (!compare(m, a, port, '')) continue;
            mods++;
            tapAll(m, device(a, port));                     // every switch now the other way: other cells and pages show
            compare(m, a, port, ' (switched)');
        }
    } finally { globalThis.fill_rect = was; }
    ok(`the fleet was compared (${mods} modules, ${pages} pages)`, mods > 60 && pages > 1000);
    eq('every page is the Move\'s, pixel by pixel', differ.slice(0, 12).join(' '), '');
    eq('its cells are copied whole, and none is lost', loose.slice(0, 12).join(' '), '');
    ok(`there are two-valued controls to tap (${pairs})`, pairs > 60);
    eq('a tap swaps each, and a second one swaps it back', stuck.slice(0, 12).join(' '), '');
}
