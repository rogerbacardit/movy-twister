/* schwung-overlay-widgets.ts — which cells a module's canvas.js draws. Pure and with no
 * imports: movy reads it on the Move (schwung-widgets.ts) and the web manager's /preset
 * page reads the same one in the browser (host/web/knobs.mjs). */

/** One drawer, as it will be handed to the registry. */
export interface OverlayWidget { kind: string; draw: (ctx: any) => void; nominal: any; }

/**
 * Every widget one canvas overlay publishes.
 *
 * THE SHAPES ARE UPSTREAM'S (`registerOverlayWidgets`, widget_registry.mjs),
 * MIRRORED RATHER THAN CALLED. Calling it through the door would put this
 * decision behind the library, where nothing without a Schwung checkout can see
 * it — and it is the decision that goes wrong invisibly. The cost of mirroring
 * is bounded, because a shape movy does not know about registers nothing and
 * the built-in draws: the fall-through either way.
 *
 *   widgetKind:  "custom:a"                  + drawCell   (one widget)
 *   widgetKinds: ["custom:a", "custom:b"]    + drawCell   (one drawer, the kind
 *                                                         says which cell)
 *   widgetKinds: { "custom:a": fn | { draw | drawCell, nominal } }
 *
 * The singular is read FIRST, so a module spelling both keeps the richer entry
 * for the name they share, and a module may use more than one shape.
 */
export function overlayWidgets(ov: any): OverlayWidget[] {
    const out: OverlayWidget[] = [];
    if (!ov || typeof ov !== 'object') return out;
    const fallback = typeof ov.drawCell === 'function' ? ov.drawCell.bind(ov) : null;
    const nominal = ov.widgetNominal || null;
    const add = (kind: any, draw: any, nom: any) => {
        if (typeof kind !== 'string' || !kind.startsWith('custom:')) return;
        if (typeof draw !== 'function') return;
        out.push({ kind, draw, nominal: nom || nominal });
    };
    if (typeof ov.widgetKind === 'string') add(ov.widgetKind, fallback, nominal);
    const many = ov.widgetKinds;
    if (Array.isArray(many)) {
        for (const k of many) add(k, fallback, nominal);
    } else if (many && typeof many === 'object') {
        for (const k of Object.keys(many)) {
            const e = many[k];
            if (typeof e === 'function') add(k, e.bind(ov), nominal);
            else if (e && typeof e === 'object') {
                const d = typeof e.draw === 'function' ? e.draw
                        : (typeof e.drawCell === 'function' ? e.drawCell : null);
                add(k, d ? d.bind(ov) : null, e.nominal || e.widgetNominal);
            }
        }
    }
    return out;
}
