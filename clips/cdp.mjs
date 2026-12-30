import { spawn } from 'node:child_process'; import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function open({ port, w = 390, h = 760, touch = true, user = readFileSync('/tmp/pk/user.js','utf8'), base='http://localhost:8082' }) {
  const dir = mkdtempSync('/tmp/pk/chrome-');
  const pr = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
  let t; for (let i = 0; i < 80 && !t; i++) { await sleep(150); t = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((x) => x.type === 'page')).catch(() => null); }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0, files = null; const wait = new Map(); const errors = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0,300));
    else if (m.method === 'Page.fileChooserOpened') void send('DOM.setFileInputFiles', { files, backendNodeId: m.params.backendNodeId }); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, (m) => r(m.result ?? m)); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Emulation.setFocusEmulationEnabled', { enabled: true }); await send('Page.setInterceptFileChooserDialog', { enabled: true });
  const size=(w,h)=>send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: touch, screenWidth: w, screenHeight: h }); await size(w,h);
  if (touch) { await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1' }); }
  await send('Page.addScriptToEvaluateOnNewDocument', { source: user });
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); return r.result?.value ?? r.exceptionDetails?.exception?.description; };
  const touches = (type, pts) => send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
  const rect = (sel) => ev(`(()=>{const e=${sel};if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width,h:r.height}})()`);
  const p = { send, ev, errors, size, touches, rect, base, files: (f) => { files = f; },
    async go(u, ms = 4000) { await send('Page.navigate', { url: base + u }); await sleep(ms); },
    async shot(n) { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`/tmp/pk/${n}.png`, Buffer.from(r.data, 'base64')); },
    async tap(x, y) { if (!touch) { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); } else { await touches('touchStart', [[x, y]]); await sleep(30); await touches('touchEnd', []); } await sleep(350); },
    async drag(x1, y1, x2, y2, { steps = 14, ms = 16, hold = 0, mid } = {}) { await touches('touchStart', [[x1, y1]]); await sleep(60); for (let i = 1; i <= steps; i++) { await sleep(ms); await touches('touchMove', [[x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps]]); } if (hold) await sleep(hold); await mid?.(); await touches('touchEnd', []); await sleep(500); },
    label: (l) => rect(`[...document.querySelectorAll('[aria-label]')].filter(e=>e.getAttribute('aria-label').startsWith(${JSON.stringify(l)})&&e.offsetWidth).pop()`),
    text: (l) => rect(`[...document.querySelectorAll('div,span,button')].filter(e=>e.childElementCount===0&&e.textContent.trim()===${JSON.stringify(l)}&&e.offsetWidth).pop()`),
    async press(l) { const b = (await p.label(l)) ?? (await p.text(l)); if (!b) { await p.shot('missing'); throw Error('missing ' + l); } await p.tap(b.x, b.y); },
    has: (t) => ev(`document.body.innerText.includes(${JSON.stringify(t)})`), body: () => ev('document.body.innerText'),
    async until(x, ms = 15000) { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(x)) return true; await sleep(100); } return false; },
    close() { ws.close(); pr.kill(); } };
  return p;
}
