/* browser-test/web-page-kit.mjs — a real browser for the web manager's page tests
 * (web-song-page.mjs, web-clip-editor.mjs): a throwaway profile, driven over CDP.
 * BROWSER = its binary (default: Brave). `shots` = a folder for screenshots, or none. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BROWSER = process.env.BROWSER || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';

export async function openBrowser(shots) {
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
    const score = { fails: 0 };
    const eq = (label, a, b) => { const g = JSON.stringify(a) === JSON.stringify(b); if (!g) score.fails++; console.log(`  ${g ? '✓' : '✗'} ${label}` + (g ? '' : `\n      got  ${JSON.stringify(a)}\n      want ${JSON.stringify(b)}`)); };
    const until = async (label, e, want) => { let v; for (let i = 0; i < 60; i++) { v = await ev(e); if (JSON.stringify(v) === JSON.stringify(want)) break; await sleep(50); } eq(label, v, want); };
    const click = async (sel, count = 1) => {
        const p = await ev(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
        for (let c = 1; c <= count; c++) { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: c }); await sleep(60); }
    };
    const key = async (k) => { const code = { Enter: 13, Escape: 27 }[k]; for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code }); };
    const shot = async (name) => { if (shots) writeFileSync(join(shots, name + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

    const at = (sel) => ev(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
    const close = async () => { ws.close(); br.kill(); await sleep(500); rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); };
    const go = async (url) => {
        await cdp('Runtime.enable'); await cdp('Page.enable');
        await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1024, deviceScaleFactor: 1, mobile: false });
        await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `sessionStorage.setItem('pin','1234')` });
        await cdp('Page.navigate', { url });
    };
    return { cdp, ev, eq, until, click, key, shot, at, sleep, errors, score, go, close };
}
