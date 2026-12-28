/* The Move's own parameter pages, in the browser (the /preset page of the web manager).
 *
 * Schwung's param_pages is plain JavaScript with every device call injected, so the page
 * runs the PINNED copy movy ships, unmodified: the same planner, the same drawing and the
 * same knob feel. A button, a switch, an enum box or an envelope is therefore drawn here
 * exactly as on the Move, and a new kind of cell arrives with a pin bump.
 * Bundled by scripts/gen-web-js.mjs into WEB_KNOBS_JS.
 *
 * The Move lays a page out as two rows of four 32 px cells. The web shows many pages at
 * once and puts their cells where they fit: a page is drawn whole on one 128x64 buffer,
 * and its cells are copied from there. */
import { createController, LAYOUT_MOVY } from '/data/UserData/schwung/shared/param_pages/page_controller.mjs';
import { displayValue, movyBandLayout, widgetKindFor } from '/data/UserData/schwung/shared/param_pages/render_page_movy.mjs';
import { enumIndexOf, flipsOnClick, isTrigger, isTurnable, KIND_ENUM, KIND_NUMBER } from '/data/UserData/schwung/shared/param_pages/param_meta.mjs';
import { PAGE_KNOBS } from '/data/UserData/schwung/shared/param_pages/page_plan.mjs';
import * as bigNum from '/data/UserData/schwung/shared/param_pages/font_big_num.mjs';
import { clearWidgets, registerWidget } from '/data/UserData/schwung/shared/param_pages/widget_registry.mjs';
import { childIndexFromWire, childIndexParam, resolveChildKey } from '/data/UserData/schwung/shared/param_pages/child_key.mjs';
import { createPageVisible, markGatesDue } from '../../src/renderer/schwung-page-visible.ts';
import { overlayWidgets } from '../../src/renderer/schwung-overlay-widgets.ts';
import { fontPrint, fontWidth, FONT_HEIGHT } from '../../src/font/index.ts';

const W = 128, H = 64;
const RECT = { x: 0, y: 10, w: W, h: 47 };                    // src/renderer/layout.ts GRID_BODY_RECT
const BANDS = { header: false, bank: false, footer: false };  // movy draws its own chrome
const ROWS = movyBandLayout({ rect: RECT, bands: BANDS }).rows;
/** A cell as the Move draws it: a knob with its label. */
export const CELL_W = W / 4, CELL_H = ROWS[1].rowY - ROWS[0].rowY, ROW_Y = ROWS.map((r) => r.rowY);

const fb = new Uint8Array(W * H);
function fill(x, y, w, h, c) {
    const x1 = Math.min(W, x + w), y1 = Math.min(H, y + h);
    for (let j = Math.max(0, y | 0); j < y1; j++) for (let i = Math.max(0, x | 0); i < x1; i++) fb[j * W + i] = c ? 1 : 0;
}
/* The font draws through the device's global blitter; here that is this buffer. */
globalThis.fill_rect = fill;
const CTX = { fillRect: fill, print: (x, y, t, c) => fontPrint(x, y, t, c ? 1 : 0), textWidth: fontWidth, fontHeight: FONT_HEIGHT };

/** One chain slot's pages. `io.get(key)` answers `<slot>:<param>` from what the Move last
 *  sent (null = not known yet), `io.set(key, value)` sends a write. */
export function createDevice(slot, io) {
    const ctl = createController({ getParam: io.get, setParam: io.set, announce() {}, heldStep: () => -1, deleteHeld: () => false, sceneArmed: () => false });
    ctl.setLayout(LAYOUT_MOVY);
    /* Which cells and pages apply now (mrsample's loop, DR32's page per drum engine): movy's own rule. */
    const visible = createPageVisible(ctl, { childIndexFromWire, childIndexParam, resolveChildKey }, io.get, (k) => (k.includes(':') ? k : slot + ':' + k));
    const shown = () => ctl.pages.map((p, i) => ({ name: p.name, at: i, p })).filter(({ p }) => p.kind === PAGE_KNOBS && !p.canvas && (p.keys || []).some(Boolean));
    /* Two values and nothing between: a tap swaps them. Modules write it as a two-option
     * enum or as a whole number with two steps, and the Move draws either. */
    const isPair = (m) => isTurnable(m) && (m.kind === KIND_ENUM ? m.options?.length === 2 : m.kind === KIND_NUMBER && (m.step || 1) === 1 && m.max - m.min === 1 && m.type === 'int');
    const cellOf = (i) => {
        const key = ctl.page?.keys?.[i], meta = key ? ctl.metaAt(i) : null;
        if (!meta) return null;
        const v = ctl.state.values[key], list = meta.kind === KIND_ENUM && !isTrigger(meta);
        return { key, name: meta.label || meta.key, value: displayValue(v, meta), trigger: isTrigger(meta), flips: flipsOnClick(meta) || isPair(meta), turns: isTurnable(meta),
                 dial: widgetKindFor(meta) === 'knob',            // a picture of a number: the page writes the number under it
                 list, options: list ? (meta.options || []).map(String) : [], index: list ? enumIndexOf(meta, v) : -1 };
    };
    return {
        ctl,
        /** (Re)plan from the contract `io.get` now answers. */
        load: (track) => { ctl.load({ slot: track, component: slot, visible }); },
        /** The params that decide what is shown; `regate` after one may have changed on the Move. */
        gates: () => [...(ctl.state.conditionKeys || [])].map((k) => (k.includes(':') ? k : slot + ':' + k)),
        regate: () => markGatesDue(ctl),
        pages: () => shown().map(({ name, at }) => ({ name, at })),
        page: () => ctl.pageIndex,
        goTo: (at) => ctl.goToPage(at, { remember: false }),
        /** The reads are local, so a burst of ticks costs nothing and fills the page at once. */
        tick: (n = 12) => { for (let i = 0; i < n; i++) ctl.tick(); },
        cell: cellOf,
        turn: (i, d, fine) => ctl.onKnobTurn(i, d, performance.now(), { fine: !!fine }),
        touch: (i, down) => ctl.onKnobTouch(i, down),
        /** A tap: what a jog click does with this knob held. Returns what only a screen can do. */
        click: (i) => {
            const meta = ctl.metaAt(i), key = ctl.page?.keys?.[i], v = ctl.state.values[key];
            if (isPair(meta) && !flipsOnClick(meta)) { meta.kind === KIND_ENUM ? ctl.commitEnum(key, enumIndexOf(meta, v) === 1 ? 0 : 1) : ctl.commitValue(key, Number(v) === meta.max ? meta.min : meta.max); return null; }
            ctl.onKnobTouch(i, true); const r = ctl.onClick(i) || ctl.takePending?.() || null; ctl.onKnobTouch(i, false); return r;
        },
        /** Choose option `n` of a list. */
        pick: (key, n) => ctl.commitEnum(key, n),
        /** Every page as units: a cell, or the cells one picture spans (an envelope, a filter
         *  curve), which must stay side by side. `keys` tells what a unit shows. */
        layout() {
            const was = ctl.pageIndex, out = shown().map(({ name, at, p }) => {
                ctl.goToPage(at, { remember: false });
                const groups = ctl.vizGroups(), units = [];
                for (let i = 0; i < 8;) {
                    const g = groups.find((x) => x.slotStart === i && x.slotSpan > 1), n = g ? Math.min(g.slotSpan, 4 - (i & 3)) : 1;
                    const keys = p.keys.slice(i, i + n).filter(Boolean);
                    if (keys.length) units.push({ i, n, keys });
                    i += n;
                }
                return { name, at, units };
            });
            ctl.goToPage(was, { remember: false });
            return out;
        },
        /** Changes when the pages were planned again (a gate opened or closed one). */
        planned: () => ctl.pages,
        /** Draws the page and returns a number that is the same while the picture is. */
        paint() {
            fb.fill(0);
            ctl.render(CTX, { title: '', bands: BANDS, rect: RECT });
            let h = 0;
            for (let i = RECT.y * W; i < (RECT.y + RECT.h) * W; i++) h = (h * 31 + fb[i]) | 0;
            return h;
        },
        /** Copies `n` cells of the page just painted, from cell `at`, into an RGBA array n*CELL_W wide. */
        copy(rgba, at, n, ink) {
            const x0 = (at & 3) * CELL_W, y0 = ROWS[at >> 2].rowY, w = n * CELL_W;
            for (let y = 0; y < CELL_H; y++) for (let x = 0; x < w; x++) {
                const o = (y * w + x) * 4;
                rgba[o] = ink[0]; rgba[o + 1] = ink[1]; rgba[o + 2] = ink[2]; rgba[o + 3] = y0 + y < RECT.y + RECT.h && fb[(y0 + y) * W + x0 + x] ? 255 : 0;
            }
        },
        frame: () => fb,
    };
}

/* What a module's canvas.js may import from the host: the one file any module on the
 * fleet does (DR32's big pad number). Another import leaves the built-in cell, as on a
 * Move whose copy of the script did not load. */
const SHARED = { 'font_big_num.mjs': bigNum };
const owned = new Map();        // slot -> its widgets: the registry can only be emptied whole
/** Registers the cells a module draws itself (its canvas.js); '' = it has none. */
export function useCanvas(owner, source) {
    let widgets = [];
    if (source) try {
        const js = source.replace(/^import\s*\{([^}]*)\}\s*from\s*["'][^"']*\/([\w.]+)["'];?/gm, (all, names, file) => {
            if (!SHARED[file]) throw new Error('canvas.js imports ' + file);
            return `const {${names.replace(/\bas\b/g, ':')}} = __shared[${JSON.stringify(file)}];`;
        });
        const g = {};           // its globals stay its own: two modules publish the same names
        new Function('globalThis', '__shared', js)(g, SHARED);
        const ov = typeof g.canvas_overlay === 'function' ? g.canvas_overlay() : g.canvas_overlay;
        widgets = overlayWidgets(ov);
    } catch (e) { console.warn('canvas.js of ' + owner + ': ' + e.message); }
    owned.set(owner, widgets);
    clearWidgets();
    for (const list of owned.values()) for (const w of list) registerWidget(w.kind, { draw: w.draw, nominal: w.nominal });
    return widgets.length;
}
