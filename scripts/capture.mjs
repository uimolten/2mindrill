#!/usr/bin/env node
/**
 * Matched screenshots and frame timings of the 3D field, with no extra dependencies:
 * starts a headless Chrome, drives it over the DevTools protocol, and replays the same
 * input sequence every run against the dev fixture (/play?fixture=drive: Rivers,
 * own 16, 3rd & 19, 1:38).
 *
 *   node scripts/capture.mjs --url http://localhost:3012 --out shots/after [--size 1920x980] [--perf]
 *
 * Shots: select (play tray), dagger-pre (Dagger called, routes up), pocket (0.9 s
 * after the snap), release (throw), catch/run (later in the play). --perf records
 * frame times for 3 x 30 s after a 10 s warm-up and writes perf.json next to them.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const URL_BASE = arg('url', 'http://localhost:3012');
const OUT = path.resolve(arg('out', 'shots'));
const [W, H] = arg('size', '1920x980').split('x').map(Number);
const PERF = process.argv.includes('--perf');
const MOBILE = W < 900;
const CHROME = arg(
  'chrome',
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((p) => fs.existsSync(p)),
);
fs.mkdirSync(OUT, { recursive: true });

const port = 9300 + Math.floor(Math.random() * 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tmd-cap-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  `--window-size=${W},${H}`,
  '--ignore-gpu-blocklist',
  '--enable-unsafe-swiftshader',
  '--autoplay-policy=no-user-gesture-required',
  '--mute-audio',
  ...(PERF ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  'about:blank',
]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

const ws = new WebSocket(await target());
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let nextId = 1;
const waiting = new Map();
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) {
    const { res, rej } = waiting.get(msg.id);
    waiting.delete(msg.id);
    msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
  }
});
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = nextId++;
    waiting.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: MOBILE });
if (MOBILE) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
// Same random draw every run (the sim takes its own seeds; this pins everything else)
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => { let s = 1234567; Math.random = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();`,
});

const flags = arg('flags', '');
await send('Page.navigate', { url: `${URL_BASE}/play?fixture=drive&seed=4242${flags ? `&${flags}` : ''}` });
// Wait for the stadium to load and the model file to swap in
for (let i = 0; i < 120; i++) {
  const ready = await evaluate(`Boolean(document.querySelector('canvas')) && !document.body.innerText.includes('Loading the stadium')`);
  if (ready) break;
  await sleep(500);
}
await sleep(4000);

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  console.log('shot', name);
}
async function key(code, keyText, ms = 60) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key: keyText, windowsVirtualKeyCode: keyText.length === 1 ? keyText.toUpperCase().charCodeAt(0) : code === 'Space' ? 32 : 0 });
  await sleep(ms);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key: keyText });
}

await shot('select');
await key('Digit5', '5'); // Dagger
await sleep(2500);
await shot('dagger-pre');

if (PERF) {
  // Frame times from requestAnimationFrame, as the page sees them
  await evaluate(`window.__ft = []; window.__cpu = []; (function f(t){ const a = window.__ftl; if (a !== undefined) window.__ft.push(t - a); window.__ftl = t; const st = window.__tmdStats; if (st) window.__cpu.push(st.cpuMs); requestAnimationFrame(f); })(performance.now()); 0`);
  await sleep(10000);
  const runs = [];
  for (let r = 0; r < 3; r++) {
    await evaluate('window.__ft = []; window.__cpu = []; 0');
    await sleep(30000);
    const ft = await evaluate('window.__ft');
    const sorted = [...ft].sort((a, b) => a - b);
    const st = await evaluate('JSON.stringify(window.__tmdStats || null)');
    const cpu = (await evaluate('window.__cpu')).sort((a, b) => a - b);
    runs.push({ stats: st ? JSON.parse(st) : null, cpuMedianMs: cpu[cpu.length >> 1], cpuP95Ms: cpu[Math.floor(cpu.length * 0.95)], frames: ft.length, medianFps: 1000 / sorted[sorted.length >> 1], p95ms: sorted[Math.floor(sorted.length * 0.95)], heapMB: (await evaluate('performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null')) ?? null });
  }
  const info = await evaluate('JSON.stringify(window.__tmdStats || null)');
  fs.writeFileSync(path.join(OUT, 'perf.json'), JSON.stringify({ size: `${W}x${H}`, runs, renderer: info ? JSON.parse(info) : null }, null, 2));
  console.log('perf', JSON.stringify(runs));
}

if (process.argv.includes("--pre-only")) { ws.close(); chrome.kill(); process.exit(0); }
await key("Space", " ");
await sleep(900);
await shot('pocket');
// Throw to the primary (WR1 on the dig) with a click ahead of him
const aim = await evaluate(`window.__tmdAimAt ? window.__tmdAimAt('wr1') : null`);
if (aim) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: aim.x, y: aim.y });
  await sleep(300);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: aim.x, y: aim.y, button: 'left', clickCount: 1 });
  await sleep(80);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: aim.x, y: aim.y, button: 'left', clickCount: 1 });
  await sleep(250);
  await shot('release');
  await sleep(1200);
  await shot('catch');
} else {
  await sleep(1500);
  await shot('running');
}
await sleep(1500);
await shot('after');

ws.close();
chrome.kill();
try {
  fs.rmSync(profile, { recursive: true, force: true });
} catch {
  /* Chrome may still hold files */
}
