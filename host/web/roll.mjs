/* The big clip editor of the SONG page: a piano roll over one clip. Bundled as the global
 * ROLL and served as /roll.js (scripts/gen-web-js.mjs); the note rules are roll-model.mjs.
 *
 * The page hands it the clip and a few functions (index.html, editClip). A finished gesture
 * changes the local copy at once and sends only what changed, by exact tick and pitch: the
 * rest of the clip is never rewritten, so a recorded take keeps its timing. Pitches here are
 * as HEARD; the clip's transpose (`tr`) comes off on the way to the Move. */
import { applyEdits, diff, history, inBox, key, move, noteAt, put, remove, resize, setVel, snap, sortNotes } from './roll-model.mjs';

const TPS = 24, BAR = 384, STEPS = 256, CHUNK = 100, RULER = 22, LANE = 78, ROWS = 128;
const GRIDS = [['1/4', 96], ['1/8', 48], ['1/8T', 32], ['1/16', 24], ['1/16T', 16], ['1/32', 12], ['OFF', 1]];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], BLACK = [1, 3, 6, 8, 10];
const name = (p) => NAMES[p % 12] + (Math.floor(p / 12) - 1);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const FONT = 'ui-monospace,Menlo,monospace';

const CSS = `#roll{position:fixed;inset:0;z-index:65;background:#000c;display:flex;padding:14px;font:600 10px ${FONT};letter-spacing:.08em;color:#ddd}
#roll .rl-rp{flex:1;min-width:0;display:flex;flex-direction:column;background:#0c0c0e;border:1px solid var(--tc);border-radius:10px;overflow:hidden;outline:none}
#roll .rl-rh{flex:none;display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px;padding:9px 12px;border-bottom:1px solid #222}
#roll .rl-rt{font-size:13px;letter-spacing:.04em;color:#000;background:var(--tc);border-radius:5px;padding:4px 8px}
#roll .rl-rn{color:#fff;font-size:12px;letter-spacing:.04em}#roll .rl-ri{color:#999}#roll .rl-sp{flex:1}
#roll .rl-g{display:flex;align-items:center;gap:4px}#roll .rl-g>span{color:#888;margin-right:3px}
#roll button{font:inherit;letter-spacing:inherit;color:#ddd;background:#17171b;border:1px solid #333;border-radius:6px;padding:6px 9px;min-height:28px;cursor:pointer}
#roll button:hover{background:#24242a}#roll button:focus-visible{outline:2px solid #fff;outline-offset:1px}
#roll button[aria-pressed=true]{background:var(--tc);border-color:var(--tc);color:#000}#roll button:disabled{opacity:.35;cursor:default}
#roll .rl-val{min-width:62px;text-align:center;color:#fff}
#roll .rl-rb{flex:1;min-height:0;display:grid;grid-template-columns:54px minmax(0,1fr);grid-template-rows:minmax(0,1fr) ${LANE}px}
#roll canvas{display:block;touch-action:none;user-select:none;-webkit-user-select:none}
#roll .rl-sc{overflow:auto;scrollbar-width:thin;scrollbar-color:#444 #0c0c0e;overscroll-behavior:contain}#roll .rl-sc canvas{position:sticky;left:0;top:0}
#roll .rl-rk{overflow:hidden;cursor:ns-resize}#roll .rl-rl{border-top:1px solid #2a2a30;padding:8px 6px;color:#888;font-size:8px}
#roll .rl-rv{border-top:1px solid #2a2a30;overflow:hidden;cursor:ns-resize}
#roll .rl-rf{flex:none;padding:6px 12px;border-top:1px solid #222;color:#888;letter-spacing:.03em;font-weight:500}
#roll .rl-ro{flex:none;padding:7px 12px;background:#3a2a00;color:#ffd27a;letter-spacing:.03em}#roll .rl-ro[hidden]{display:none}
@media (pointer:coarse){#roll button{min-height:36px;padding:8px 12px}}`;

let E = null;
export const isOpen = () => !!E;
export function close() { if (E) E.close(); }

const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const norm = (c) => ({ notes: sortNotes((c?.notes ?? []).map((n) => ({ tick: n.tick, gate: n.gate, pitch: n.pitch, vel: n.vel || 100 }))), len: c?.len || 16, loop: c?.loop || 0, tr: c?.tr || 0 });
const sig = (c) => JSON.stringify([c.len, c.loop, c.tr, sortNotes(c.notes).map((n) => [n.tick, n.gate, n.pitch, n.vel])]);

/** o = { title, name, color, drum, clip|null, canEdit(), why, toast(msg), send(edits,len,g) → {ok}, load() → clip|null|undefined,
 *        play(), stop(), del(), blocked(), onClose(clip, changed) } */
export function open(o) {
    close();
    if (!document.getElementById('rollcss')) { const s = mk('style'); s.id = 'rollcss'; s.textContent = CSS; document.head.appendChild(s); }

    /* ---- state: `cur` is what the user sees, `sent` what the Move has confirmed ---- */
    const first = norm(o.clip), coarse = matchMedia('(pointer:coarse)').matches;
    let meta = { loop: first.loop, tr: first.tr }, cur = { notes: first.notes, len: first.len }, sent = cur, disk = sig(first);
    let sel = new Set(), live = null, box = null, drag = null, grid = TPS, tool = 'draw', lastVel = 100, lastTap = null;
    let busy = false, locked = false, alive = true, changed = false, edits = 0, acked = 0, gid = '', pxT = 1, raf = 0;
    const rh = coarse ? 20 : 15, hist = history(cur), fingers = new Map();
    const win = () => ({ lo: meta.loop * TPS, hi: (meta.loop + cur.len) * TPS, pmin: Math.max(0, meta.tr), pmax: Math.min(127, 127 + meta.tr) });
    const notes = () => live ?? cur.notes, writable = () => !locked && o.canEdit();
    const total = () => Math.ceil(Math.max(win().hi, ...cur.notes.map((n) => n.tick + 1)) / BAR) * BAR;

    /* ---- the panel ---- */
    const root = mk('div'), panel = mk('div', 'rl-rp'), head = mk('div', 'rl-rh'), bar = mk('div', 'rl-rh'), ro = mk('div', 'rl-ro', o.why), body = mk('div', 'rl-rb');
    root.id = 'roll'; root.style.setProperty('--tc', o.color);
    panel.tabIndex = -1; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Clip editor, ' + o.title);
    const btn = (text, id, title, fn) => { const b = mk('button', '', text); b.type = 'button'; b.dataset.k = id; b.title = title; b.setAttribute('aria-label', title); b.onclick = fn; return b; };
    const group = (label, ...kids) => { const g = mk('div', 'rl-g'); if (label) g.appendChild(mk('span', '', label)); g.append(...kids); return g; };
    const info = mk('span', 'rl-ri'), status = mk('span', 'rl-ri'), lenV = mk('span', 'rl-val');
    status.setAttribute('role', 'status');
    const onMove = [btn('▶ PLAY', 'play', 'Launch this clip on the Move', o.play), btn('■ STOP', 'stop', 'Stop this track on the Move', o.stop), btn('DELETE CLIP', 'del', 'Delete the whole clip', o.del)];
    head.append(mk('span', 'rl-rt', o.title), mk('span', 'rl-rn', o.name), info, mk('span', 'rl-sp'), status,
        group('', ...onMove.slice(0, 2)), onMove[2], btn('✕ CLOSE', 'close', 'Close (Esc)', () => shut()));
    const tools = [['draw', 'DRAW', 'Click adds notes (B)'], ['select', 'SELECT', 'Drag selects notes (B)']].map(([k, t, h]) => btn(t, k, h, () => { tool = k; paint(); }));
    const grids = GRIDS.map(([t, v]) => btn(t, 'g' + v, v === 1 ? 'No grid' : 'Grid ' + t, () => { grid = v; paint(); }));
    const undoB = btn('↶ UNDO', 'undo', 'Undo (Cmd+Z)', () => step('undo')), redoB = btn('↷ REDO', 'redo', 'Redo (Shift+Cmd+Z)', () => step('redo'));
    const rmB = btn('DELETE NOTES', 'rm', 'Delete the selected notes', () => erase());
    const shorter = btn('−', 'shorter', 'Shorter clip', () => length(-1)), longer = btn('+', 'longer', 'Longer clip', () => length(1));
    bar.append(group('', ...tools), group('GRID', ...grids), group('LENGTH', shorter, lenV, longer),
        group('ZOOM', btn('−', 'out', 'Zoom out', () => zoom(1 / 1.5)), btn('FIT', 'fit', 'See the whole clip', () => { fit(true); }), btn('+', 'in', 'Zoom in', () => zoom(1.5))), group('', undoB, redoB), rmB);
    const kw = mk('div', 'rl-rk'), sc = mk('div', 'rl-sc'), space = mk('div'), vw = mk('div', 'rl-rv'), cv = mk('canvas'), kc = mk('canvas'), vc = mk('canvas');
    cv.dataset.k = 'notes'; vc.dataset.k = 'vel';
    kw.appendChild(kc); space.appendChild(cv); sc.appendChild(space); vw.appendChild(vc);
    body.append(kw, sc, mk('div', 'rl-rl', 'VELOCITY'), vw);
    panel.append(head, ro, bar, body, mk('div', 'rl-rf', coarse
        ? 'Tap = note · drag a note = move · its right edge = length · two taps = delete · two fingers, or the keys and the bar numbers = scroll'
        : 'Click = note · drag a note = move · its right edge = length · double-click = delete · Shift+drag = select · arrows = nudge'));
    root.appendChild(panel); document.body.appendChild(root);

    /* ---- geometry ---- */
    const X = (tick) => tick * pxT - sc.scrollLeft, Y = (p) => RULER + (127 - p) * rh - sc.scrollTop;
    const tickAt = (x) => (x + sc.scrollLeft) / pxT, pitchAt = (y) => 127 - Math.floor((y - RULER + sc.scrollTop) / rh);
    /* client px over layout px: the page has a CSS zoom */
    const scale = (c) => c.getBoundingClientRect().width / c.offsetWidth || 1;
    const pos = (c, e) => { const r = c.getBoundingClientRect(), k = scale(c); return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }; };
    function size(c, w, h) {
        const k = Math.min(3, (devicePixelRatio || 1) * scale(c)), W = Math.round(w * k), H = Math.round(h * k);
        if (c._w !== w || c._h !== h) { c.style.width = w + 'px'; c.style.height = h + 'px'; c._w = w; c._h = h; }
        if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
        const x = c.getContext('2d'); x.setTransform(k, 0, 0, k, 0, 0); return x;
    }
    function layout() { space.style.width = total() * pxT + 'px'; space.style.height = RULER + ROWS * rh + 'px'; }
    function fit(all) { pxT = clamp((sc.clientWidth - 2) / total(), all ? .02 : 10 / TPS, 4); layout(); sc.scrollLeft = all ? 0 : win().lo * pxT; paint(); }
    function zoom(f, at = sc.clientWidth / 2) { const t = tickAt(at); pxT = clamp(pxT * f, .02, 8); layout(); sc.scrollLeft = t * pxT - at; paint(); }

    /* ---- drawing ---- */
    function paint() { if (!raf && alive) raf = requestAnimationFrame(() => { raf = 0; if (alive) draw(); }); }
    function draw() {
        const W = sc.clientWidth, H = sc.clientHeight, w = win(), x = size(cv, W, H), all = notes(), can = writable();
        x.fillStyle = '#0c0c0e'; x.fillRect(0, 0, W, H);
        const top = clamp(pitchAt(RULER), 0, 127), low = clamp(pitchAt(H), 0, 127);
        for (let p = top; p >= low; p--) {
            const y = Y(p);
            x.fillStyle = BLACK.includes(p % 12) ? '#101013' : '#18181c'; x.fillRect(0, y, W, rh - 1);
            if (p % 12 === 0) { x.fillStyle = '#3a3a42'; x.fillRect(0, y + rh - 1, W, 1); }
        }
        const line = (every, col) => { if (every * pxT < 5) return; x.fillStyle = col; for (let t = Math.floor(tickAt(0) / every) * every; X(t) <= W; t += every) x.fillRect(Math.round(X(t)), RULER, 1, H); };
        if (grid > 1) line(grid, '#222227'); line(96, '#33333a'); line(BAR, '#5a5a64');
        x.save(); x.beginPath(); x.rect(0, RULER, W, H - RULER); x.clip();
        x.font = '600 9px ' + FONT; x.textBaseline = 'middle';
        for (const n of all) {
            const nx = X(n.tick), nw = Math.max(3, n.gate * pxT - 1), y = Y(n.pitch), on = sel.has(key(n));
            if (nx > W || nx + nw < 0 || y > H || y + rh < RULER) continue;
            x.globalAlpha = on ? 1 : .4 + .6 * n.vel / 127; x.fillStyle = on ? '#fff' : o.color; x.fillRect(nx, y, nw, rh - 1);
            x.globalAlpha = 1;
            if (on) { x.fillStyle = o.color; x.fillRect(nx + 2, y + 2, Math.max(0, nw - 4), rh - 5); }
            if (nw > 30) { x.fillStyle = '#000'; x.fillText(name(n.pitch), nx + 5, y + rh / 2); }
        }
        x.fillStyle = '#000b'; if (X(w.lo) > 0) x.fillRect(0, RULER, X(w.lo), H); if (X(w.hi) < W) x.fillRect(X(w.hi), RULER, W, H);
        if (box) { x.strokeStyle = '#fff'; x.setLineDash([4, 3]); x.strokeRect(Math.min(box.x0, box.x1), Math.min(box.y0, box.y1), Math.abs(box.x1 - box.x0), Math.abs(box.y1 - box.y0)); x.setLineDash([]); }
        x.restore();
        x.fillStyle = '#18181d'; x.fillRect(0, 0, W, RULER); x.fillStyle = o.color; x.fillRect(X(w.lo), RULER - 3, X(w.hi) - X(w.lo), 3);
        const every = [96, BAR, BAR * 2, BAR * 4].find((t) => t * pxT > 38) ?? BAR * 8;
        x.textBaseline = 'alphabetic';
        for (let t = Math.floor(tickAt(0) / every) * every; X(t) < W; t += every) { const b = Math.floor(t / BAR) + 1, q = t % BAR / 96; x.fillStyle = q ? '#777' : '#ddd'; x.fillText(q ? b + '.' + (q + 1) : String(b), X(t) + 4, 14); }
        keys(all); lane(all, w, W);

        const n = sel.size, count = all.filter((k) => k.tick >= w.lo && k.tick < w.hi).length;
        info.textContent = count + (count === 1 ? ' NOTE' : ' NOTES') + (n ? ' · ' + n + ' SELECTED' : '');
        lenV.textContent = cur.len % 16 ? cur.len + (cur.len === 1 ? ' STEP' : ' STEPS') : cur.len / 16 + (cur.len === 16 ? ' BAR' : ' BARS');
        for (const b of tools) b.setAttribute('aria-pressed', b.dataset.k === tool);
        for (const b of grids) b.setAttribute('aria-pressed', b.dataset.k === 'g' + grid);
        undoB.disabled = !can || !hist.canUndo(); redoB.disabled = !can || !hist.canRedo(); rmB.disabled = !can || !n;
        shorter.disabled = !can || cur.len <= 1; longer.disabled = !can || meta.loop + cur.len >= STEPS;
        for (const b of onMove) b.disabled = !o.canEdit();
        ro.hidden = o.canEdit(); cv.style.opacity = can ? 1 : .6;
        status.textContent = locked ? 'NOT SAVED · READING THE MOVE' : busy ? 'SAVING…' : changed ? 'SAVED' : '';
    }
    function keys(all) {
        const H = sc.clientHeight, x = size(kc, 54, kw.clientHeight), used = new Set(all.map((n) => n.pitch));
        x.fillStyle = '#0c0c0e'; x.fillRect(0, 0, 54, kw.clientHeight); x.font = '600 9px ' + FONT; x.textBaseline = 'middle';
        for (let p = clamp(pitchAt(RULER), 0, 127); p >= 0 && Y(p) < H; p--) {
            const y = Y(p), black = BLACK.includes(p % 12);
            x.fillStyle = used.has(p) ? o.color : black ? '#1c1c20' : '#d8d8dc'; x.fillRect(0, y, black ? 38 : 53, rh - 1);
            if (used.has(p) || p % 12 === 0 || !black) { x.fillStyle = used.has(p) || !black ? (p % 12 === 0 || used.has(p) ? '#000' : '#888') : '#ccc'; x.fillText(name(p), 6, y + rh / 2); }
        }
        x.fillStyle = '#18181d'; x.fillRect(0, 0, 54, RULER);
    }
    const VY = (v) => 8 + (LANE - 18) * (1 - v / 127);
    function lane(all, w, W) {
        const x = size(vc, vw.clientWidth, LANE - 1);
        x.fillStyle = '#0c0c0e'; x.fillRect(0, 0, vw.clientWidth, LANE);
        for (const n of all) {
            if (n.tick < w.lo || n.tick >= w.hi) continue;
            const nx = X(n.tick); if (nx < -8 || nx > W) continue;
            x.fillStyle = sel.has(key(n)) ? '#fff' : o.color; x.fillRect(nx, VY(n.vel), 2, LANE - VY(n.vel)); x.beginPath(); x.arc(nx + 1, VY(n.vel), 4, 0, 7); x.fill();
        }
    }

    /* ---- changes: local at once, then what differs goes to the Move ---- */
    function commit(next, len = cur.len) {
        live = null;
        if (len !== cur.len || diff(cur.notes, next).length) { cur = { notes: next, len }; hist.push(cur); touched(); }
        paint();
    }
    function touched() { changed = true; edits++; gid = Date.now().toString(36); const have = new Set(cur.notes.map(key)); sel = new Set([...sel].filter((k) => have.has(k))); layout(); flush(); paint(); }
    function step(way) { if (!writable()) return; const s = hist[way](); if (s) { cur = s; touched(); } }
    function erase() { if (sel.size && writable()) commit(remove(cur.notes, sel)); }
    function length(d) {
        if (!writable()) return;
        const n = cur.len, to = d > 0 ? (n < 16 ? n * 2 : Math.floor(n / 16) * 16 + 16) : (n <= 16 ? n >> 1 : Math.ceil(n / 16) * 16 - 16);
        commit(cur.notes, clamp(to, 1, STEPS - meta.loop));
    }
    async function flush() {
        if (busy || locked) return;
        busy = true;
        while (cur !== sent) {
            const target = cur, all = diff(sent.notes, target.notes);
            let len = target.len !== sent.len ? target.len : undefined;
            while (all.length || len !== undefined) {
                const part = all.splice(0, CHUNK), wire = part.map((e) => (e[0] === 'd' ? ['d', e[1], e[2] - meta.tr] : ['a', e[1], e[2], e[3] - meta.tr, e[4]]));
                const r = await o.send(wire, len, gid);
                if (!r || !r.ok) { busy = false; return fail(); }
                acked = Date.now();
                sent = { len: len ?? sent.len, notes: applyEdits(sent.notes, part, (meta.loop + (len ?? sent.len)) * TPS) }; len = undefined;
            }
            if (cur === target) cur = sent;          // what fitted, by the Move's own rule
        }
        busy = false; paint();
    }
    /* Refused or unanswered: what the Move has is unknown, so it is read again once its file is written. */
    async function fail() {
        locked = true; paint();
        await new Promise((r) => setTimeout(r, 2600));
        const c = alive ? await o.load() : undefined;
        locked = false;
        if (alive) adopt(norm(c === undefined ? { ...meta, ...sent } : c));
    }
    function adopt(c) {
        meta = { loop: c.loop, tr: c.tr }; cur = sent = { notes: c.notes, len: c.len }; disk = sig(c); edits++; live = null; drag = null; box = null;
        const have = new Set(c.notes.map(key)); sel = new Set([...sel].filter((k) => have.has(k)));
        hist.reset(cur); layout(); paint();
    }
    /* What was played or edited on the Move meanwhile. Its file lags ~2 s, so only news in it count, and never right after an edit. */
    async function poll() {
        paint();
        if (busy || locked || drag || document.hidden || Date.now() - acked < 4000) return;
        const at = edits, c = await o.load();
        if (!alive || c === undefined || at !== edits || busy || locked || drag) return;
        const n = norm(c), s = sig(n);
        if (s === disk) return;
        disk = s;
        if (s !== sig({ ...meta, ...sent })) adopt(n);
    }

    /* ---- pointer: notes ---- */
    function hit(p, touch) {
        const t = tickAt(p.x), n = noteAt(notes(), t, pitchAt(p.y), win());
        if (!n) return null;
        const w = n.gate * pxT;
        return { n, edge: X(n.tick) + w - p.x < Math.min(touch ? 16 : 8, w * .35) };
    }
    const cancel = () => { if (drag?.sel0) sel = drag.sel0; drag = null; live = null; box = null; paint(); };
    const spread = () => { const [a, b] = [...fingers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(30, Math.abs(a.x - b.x)) }; };
    cv.onpointerdown = (e) => {
        if (e.button > 0) return;
        const p = pos(cv, e), touch = e.pointerType === 'touch';
        cv.setPointerCapture(e.pointerId); fingers.set(e.pointerId, p); panel.focus({ preventScroll: true });
        if (fingers.size > 1) { cancel(); drag = { kind: 'pan', at: spread() }; return; }
        if (p.y < RULER) { drag = { kind: 'ruler', x: p.x }; return; }
        if (!writable()) { if (!locked) o.toast(o.why); return; }
        const h = hit(p, touch), w = win(), t = tickAt(p.x), q = pitchAt(p.y);
        drag = { x0: p.x, y0: p.y, t, q, moved: false, touch, base: cur.notes, sel0: sel, sx: p.x + sc.scrollLeft, sy: p.y + sc.scrollTop };
        if (h && (e.shiftKey || e.metaKey || e.ctrlKey)) { const k = key(h.n); sel = new Set(sel); if (!sel.delete(k)) sel.add(k); drag = null; }
        else if (h) { const k = key(h.n); drag.kind = h.edge ? 'size' : 'move'; drag.n = h.n; if (!sel.has(k)) sel = new Set([k]); drag.sel = sel; }
        else if (tool === 'select' || e.shiftKey) { drag.kind = 'box'; drag.keep = e.shiftKey ? sel : new Set(); }
        else if (t < w.lo || t >= w.hi || q < w.pmin || q > w.pmax) { drag = null; o.toast('Outside the clip: make it longer with LENGTH +'); }
        else {
            const tick = Math.max(w.lo, snap(Math.floor(t), grid)), gate = grid === 1 ? TPS : grid;
            drag.kind = 'new'; drag.n = { tick, gate, pitch: q, vel: lastVel }; live = put(cur.notes, drag.n, w.hi); sel = new Set([key(drag.n)]);
        }
        paint();
    };
    cv.onpointermove = (e) => {
        const p = pos(cv, e);
        if (fingers.has(e.pointerId)) fingers.set(e.pointerId, p);
        if (!drag) { if (!fingers.size) { const h = p.y > RULER && hit(p, false); cv.style.cursor = p.y < RULER ? 'ew-resize' : h ? (h.edge ? 'ew-resize' : 'grab') : tool === 'draw' ? 'crosshair' : 'default'; } return; }
        if (drag.kind === 'pan') { if (fingers.size < 2) return; const s = spread(), a = drag.at; sc.scrollLeft += a.x - s.x; sc.scrollTop += a.y - s.y; if (Math.abs(s.d / a.d - 1) > .01) zoom(s.d / a.d, s.x); drag.at = s; return; }
        if (drag.kind === 'ruler') { sc.scrollLeft += drag.x - p.x; drag.x = p.x; return; }
        if (!drag.moved && Math.hypot(p.x - drag.x0, p.y - drag.y0) < (drag.touch ? 8 : 4)) return;
        drag.moved = true;
        const w = win(), near = (v) => Math.round(v / grid) * grid;
        if (p.x > sc.clientWidth - 12) sc.scrollLeft += 12; else if (p.x < 12) sc.scrollLeft -= 12;
        if (p.y > sc.clientHeight - 12) sc.scrollTop += 8; else if (p.y < RULER + 6) sc.scrollTop -= 8;
        const t = tickAt(p.x), q = pitchAt(p.y), n = drag.n;
        if (drag.kind === 'move') { const r = move(drag.base, drag.sel, near(t - drag.t), q - drag.q, w); live = r.notes; sel = r.sel; }
        else if (drag.kind === 'size') { const end = n.tick + n.gate, to = Math.max(near(end + t - drag.t), snap(n.tick, grid) + grid); live = resize(drag.base, drag.sel, to - end, 1, w); }
        else if (drag.kind === 'new') { const g = Math.max(n.gate, Math.ceil((t - n.tick) / grid) * grid); live = put(drag.base, { ...n, gate: g }, w.hi); }
        else { box = { x0: drag.sx - sc.scrollLeft, y0: drag.sy - sc.scrollTop, x1: p.x, y1: p.y }; sel = new Set([...drag.keep, ...inBox(cur.notes, drag.t, t, drag.q, q, w)]); }
        paint();
    };
    cv.onpointerup = (e) => {
        fingers.delete(e.pointerId);
        const d = drag; if (!d) return;
        if (d.kind === 'pan') { if (!fingers.size) drag = null; return; }
        drag = null; box = null;
        if (d.kind === 'ruler') return;
        const tap = d.n && !d.moved ? key(d.n) : null, twice = d.kind !== 'new' && tap !== null && lastTap && lastTap.k === tap && Date.now() - lastTap.t < 400;
        lastTap = d.kind === 'new' || twice || tap === null ? null : { k: tap, t: Date.now() };
        if (twice) commit(remove(cur.notes, new Set([tap])));
        else if (d.kind === 'new' || (d.moved && d.kind !== 'box')) commit(live ?? cur.notes);
        else if (d.kind === 'box') { if (!d.moved) sel = d.keep; }
        else sel = new Set([tap]);
        paint();
    };
    cv.onpointercancel = (e) => { fingers.delete(e.pointerId); cancel(); };
    sc.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(Math.exp(-e.deltaY * .01), pos(cv, e).x); }, { passive: false });
    sc.addEventListener('scroll', paint);
    let ky = null;
    kc.onpointerdown = (e) => { kc.setPointerCapture(e.pointerId); ky = pos(kc, e).y; };
    kc.onpointermove = (e) => { if (ky === null) return; const y = pos(kc, e).y; sc.scrollTop += ky - y; ky = y; };
    kc.onpointerup = kc.onpointercancel = () => { ky = null; };
    kw.addEventListener('wheel', (e) => { sc.scrollTop += e.deltaY; }, { passive: true });

    /* ---- pointer: velocity. A bar of several selected notes moves them all; otherwise the finger paints. ---- */
    let vd = null;
    const velAt = (p) => clamp(Math.round(127 * (1 - (p.y - 8) / (LANE - 18))), 1, 127);
    function stems(x) {
        const w = win(); let best = 10, tick = -1;
        for (const n of cur.notes) { const d = Math.abs(X(n.tick) + 1 - x); if (n.tick >= w.lo && n.tick < w.hi && d < best) { best = d; tick = n.tick; } }
        const at = cur.notes.filter((n) => n.tick === tick), on = at.filter((n) => sel.has(key(n)));
        return new Set((on.length ? on : at).map(key));
    }
    function velMove(p) {
        const v = velAt(p);
        if (vd.all) live = cur.notes.map((n) => (vd.all.has(key(n)) ? { ...n, vel: clamp(n.vel + v - vd.v, 1, 127) } : n));
        else { const k = stems(p.x); if (k.size) { live = setVel(live ?? cur.notes, k, v); lastVel = v; } }
        paint();
    }
    vc.onpointerdown = (e) => {
        if (e.button > 0 || !writable()) return;
        vc.setPointerCapture(e.pointerId);
        const p = pos(vc, e), k = [...stems(p.x)];
        vd = { v: velAt(p), all: sel.size > 1 && k.some((s) => sel.has(s)) ? sel : null };
        drag = { kind: 'vel' }; velMove(p);
    };
    vc.onpointermove = (e) => { if (vd) velMove(pos(vc, e)); };
    vc.onpointerup = vc.onpointercancel = () => { if (!vd) return; vd = null; drag = null; commit(live ?? cur.notes); };

    /* ---- keyboard: nothing reaches the page underneath ---- */
    function onKey(e) {
        if (o.blocked()) return;
        e.stopPropagation();
        const cmd = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
        const nudge = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1] }[k];
        if (k === 'escape') { if (drag) cancel(); else shut(); }
        else if (k === 'tab') { const f = [...panel.querySelectorAll('button:not(:disabled)')], i = f.indexOf(document.activeElement); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); }
        else if (cmd && (k === 'z' || k === 'y')) step(k === 'y' || e.shiftKey ? 'redo' : 'undo');
        else if (cmd && k === 'a') { const w = win(); sel = inBox(cur.notes, w.lo, w.hi, 0, 127, w); paint(); }
        else if (k === 'delete' || k === 'backspace') erase();
        else if (nudge && !cmd) { if (sel.size && writable() && !drag) { const r = move(cur.notes, sel, nudge[0] * grid, nudge[1] * (e.shiftKey ? 12 : 1), win()); sel = r.sel; commit(r.notes); } }
        else if (k === 'b' && !cmd) { tool = tool === 'draw' ? 'select' : 'draw'; paint(); }
        else return;
        e.preventDefault();
    }
    function shut() {
        if (!alive) return;
        alive = false; E = null; clearInterval(timer); cancelAnimationFrame(raf);
        document.removeEventListener('keydown', onKey, true); removeEventListener('resize', layoutAll); root.remove();
        o.onClose({ ...meta, ...cur }, changed);
    }
    const layoutAll = () => { layout(); paint(); };
    document.addEventListener('keydown', onKey, true); addEventListener('resize', layoutAll);
    const timer = setInterval(poll, 4000);
    E = { close: shut };
    const ps = cur.notes.map((n) => n.pitch), mid = ps.length ? (Math.min(...ps) + Math.max(...ps)) / 2 : o.drum ? 42 : 60;
    fit(false); sc.scrollTop = (127 - mid) * rh - (sc.clientHeight - RULER) / 2;
    panel.focus(); poll();
}
