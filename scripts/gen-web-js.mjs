/* Bundles a page's code for the browser as one script that defines a global. By default
 * host/web/knobs.mjs (Schwung's pinned page code + movy's font) as `KNOBS`; with `roll`,
 * host/web/roll.mjs (the clip editor) as `ROLL`. Prints it, or writes argv[2] (- = print). */
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinnedSchwungRoot } from './lib/schwung-pinned.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const what = process.argv[3] || 'knobs';
const tree = what === 'knobs' ? pinnedSchwungRoot() : '';
const DEVICE = /^\/data\/UserData\/schwung\/(shared|shadow)\//;
const pinned = { name: 'pinned', setup: (b) => b.onResolve({ filter: DEVICE }, (a) => ({ path: a.path.replace('/data/UserData/schwung', tree + '/src') })) };
const out = process.argv[2] === '-' ? undefined : process.argv[2];
const r = await build({
    entryPoints: [resolve(ROOT, 'host/web/' + what + '.mjs')], bundle: true, minify: true, format: 'iife', globalName: what.toUpperCase(),
    target: 'safari15', plugins: [pinned], write: !!out, outfile: out, logLevel: 'warning',
});
if (!out) process.stdout.write(r.outputFiles[0].text);
