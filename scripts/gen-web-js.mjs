/* Bundles host/web/knobs.mjs (Schwung's pinned page code + movy's font) for the browser,
 * as a script that defines `KNOBS`. Prints it, or writes argv[2]. */
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinnedSchwungRoot } from './lib/schwung-pinned.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tree = pinnedSchwungRoot();
const DEVICE = /^\/data\/UserData\/schwung\/(shared|shadow)\//;
const pinned = { name: 'pinned', setup: (b) => b.onResolve({ filter: DEVICE }, (a) => ({ path: a.path.replace('/data/UserData/schwung', tree + '/src') })) };
const out = process.argv[2];
const r = await build({
    entryPoints: [resolve(ROOT, 'host/web/knobs.mjs')], bundle: true, minify: true, format: 'iife', globalName: 'KNOBS',
    target: 'safari15', plugins: [pinned], write: !!out, outfile: out, logLevel: 'warning',
});
if (!out) process.stdout.write(r.outputFiles[0].text);
