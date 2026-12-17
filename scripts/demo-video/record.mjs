// Records the narrated demo video: drives the running app in headless Edge over the
// DevTools protocol, captures frames with Page.startScreencast, then muxes the scene
// voiceovers with ffmpeg.
//   node scripts/demo-video/record.mjs <audioDir> <out.mp4> <workDir>
// Needs: the app running at APP_URL (default http://localhost:3000), Edge, ffmpeg/ffprobe.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [audioDir, outFile, workDir] = process.argv.slice(2);
if (!audioDir || !outFile || !workDir) throw new Error('usage: record.mjs <audioDir> <out.mp4> <workDir>');
const APP = process.env.APP_URL || 'http://localhost:3000';
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9339;
const scenes = JSON.parse(fs.readFileSync(new URL('./scenes.json', import.meta.url), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const probe = (f) => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

const framesDir = path.join(workDir, 'frames');
fs.rmSync(framesDir, { recursive: true, force: true });
fs.mkdirSync(framesDir, { recursive: true });

// ---------- Edge + CDP ----------
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(workDir, 'edge-profile')}`, '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
let targets;
for (let i = 0; i < 50 && !targets; i++) {
  await sleep(200);
  targets = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).catch(() => null);
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
const frames = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? rej(new Error(m.error.message)) : res(m.result);
  } else if (m.method === 'Page.frameNavigated' && !m.params.frame.parentId) {
    console.log('navigated:', m.params.frame.url);
  } else if (m.method === 'Page.screencastFrame') {
    const file = path.join(framesDir, `f${String(frames.length).padStart(5, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(m.params.data, 'base64'));
    frames.push({ file, t: Date.now() / 1000 });
    send('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
  }
};
function send(method, params = {}) {
  return new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function js(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

// ---------- In-page overlay helpers (cursor, focus ring, captions, title cards) ----------
const OVERLAY = `(() => {
  const css = document.createElement('style');
  css.textContent = \`
  #dmCursor{position:fixed;z-index:99999;left:800px;top:450px;width:26px;height:26px;pointer-events:none;transition:left .75s cubic-bezier(.4,0,.2,1),top .75s cubic-bezier(.4,0,.2,1);filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))}
  #dmCursor.click::after{content:'';position:absolute;left:-14px;top:-14px;width:28px;height:28px;border-radius:50%;border:3px solid #00baf2;animation:dmPing .5s ease-out}
  @keyframes dmPing{from{transform:scale(.3);opacity:1}to{transform:scale(1.6);opacity:0}}
  .dmRing{outline:3px solid #ffb400 !important;outline-offset:3px;border-radius:6px;box-shadow:0 0 0 8px rgba(255,180,0,.22) !important;transition:outline-color .3s}
  #dmCap{position:fixed;z-index:99998;left:50%;bottom:14px;transform:translateX(-50%);max-width:1180px;width:calc(100% - 80px);background:rgba(0,22,56,.9);color:#fff;border-radius:12px;padding:9px 18px;font:500 17px/1.35 'Segoe UI',system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.3);display:flex;gap:14px;align-items:center;opacity:0;transition:opacity .35s}
  #dmCap b{color:#00baf2;white-space:nowrap;font-weight:700;font-size:15px;border-right:1px solid rgba(255,255,255,.25);padding-right:14px}
  #dmCard{position:fixed;inset:0;z-index:100000;background:radial-gradient(ellipse at 30% 20%,#0a4aa6 0%,#002e6e 55%,#001a40 100%);color:#fff;display:flex;flex-direction:column;justify-content:center;padding:0 120px;font-family:'Segoe UI',system-ui,sans-serif;opacity:0;transition:opacity .6s;pointer-events:none}
  #dmCard.show{opacity:1}
  #dmCard .dk{font-size:22px;letter-spacing:.18em;text-transform:uppercase;color:#00baf2;font-weight:700}
  #dmCard h1{font-size:76px;margin:.15em 0 .1em;font-weight:800}
  #dmCard h1 span{color:#00baf2}
  #dmCard p{font-size:29px;max-width:1150px;line-height:1.4;color:#dce8ff;margin:.35em 0}
  #dmCard .drow{display:flex;gap:22px;margin-top:34px;flex-wrap:wrap}
  #dmCard .dpill{color:#eaf2ff !important;line-height:1.35;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.22);border-radius:14px;padding:14px 20px;font-size:21px;max-width:330px}
  #dmCard .dpill b{display:block;color:#00baf2 !important;color:#00baf2;font-size:27px;margin-bottom:3px}
  #dmCard .dfoot{position:absolute;bottom:42px;left:120px;font-size:19px;color:#9fb6dc}\`;
  document.head.appendChild(css);
  const cur = document.createElement('div');
  cur.id = 'dmCursor';
  cur.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  const cap = document.createElement('div'); cap.id = 'dmCap';
  const card = document.createElement('div'); card.id = 'dmCard';
  document.body.append(cur, cap, card);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let capTimers = [];
  window.__demo = {
    async find(sel, text, timeout = 4000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        const el = [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text));
        if (el && el.getBoundingClientRect().width) return el;
        await sleep(100);
      }
      throw new Error('not found: ' + sel + ' ' + (text || ''));
    },
    async point(sel, text, { click = true, ring = 1800 } = {}) {
      const el = await this.find(sel, text);
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      await sleep(60);
      const r = el.getBoundingClientRect();
      cur.style.left = r.left + Math.min(r.width / 2, 60) + 'px';
      cur.style.top = r.top + r.height / 2 + 'px';
      await sleep(800);
      el.classList.add('dmRing');
      setTimeout(() => el.classList.remove('dmRing'), ring);
      if (click) {
        cur.classList.remove('click'); void cur.offsetWidth; cur.classList.add('click');
        await sleep(160);
        el.click();
      }
      return true;
    },
    async type(sel, text, ms = 55) {
      const el = await this.find(sel);
      el.focus(); el.value = '';
      for (const ch of text) { el.value += ch; await sleep(ms); }
    },
    caption(title, sentences, durs) {
      capTimers.forEach(clearTimeout); capTimers = [];
      let t = 0;
      sentences.forEach((s, i) => {
        capTimers.push(setTimeout(() => { cap.innerHTML = (title ? '<b>' + title + '</b>' : '') + '<span>' + s + '</span>'; cap.style.opacity = 1; }, t * 1000));
        t += durs[i];
      });
    },
    hideCaption() { cap.style.opacity = 0; },
    card(html) { card.innerHTML = html; card.classList.add('show'); },
    hideCard() { card.classList.remove('show'); },
    mark(step) { doneSteps.add(String(step)); render(); },
  };
})()`;

const INTRO_CARD = `<div class="dk">Paytm Build for India AI Hackathon · Theme 3: Credit</div>
<h1>Paytm <span>Bharosa</span> भरोसा</h1>
<p>AI that turns kirana <b>udhaar</b> (informal shop credit) into verified credit history, and then into formal credit.</p>
<div class="drow"><div class="dpill"><b>Voice-first</b>Marathi · Hindi · English on the AI Soundbox</div><div class="dpill"><b>Two-sided verified</b>customer confirms each entry, DPDP consent</div><div class="dpill"><b>Credit + safety</b>explainable score, Postpaid, graph fraud AI</div></div>
<div class="dfoot">Team Dooms · Working prototype · Synthetic demo data</div>`;
const OUTRO_CARD = `<div class="dk">Why it wins</div>
<h1>Without AI, <span>no Bharosa</span></h1>
<p>Voice ledger · UPI reconciliation · explainable score · fraud graph: each step needs AI.</p>
<div class="drow"><div class="dpill"><b>45-day pilot</b>300 Soundbox kiranas, one Tier-3 district</div><div class="dpill"><b>Kill metric</b>≥ 95% on-time first repayment by new-to-credit users</div><div class="dpill"><b>Compliant by design</b>Paytm as LSP · KFS · DPDP consent · bureau reporting by lender</div></div>
<p style="margin-top:38px;font-size:34px;color:#fff"><b>Your kirana already trusts you. Now Paytm can too.</b></p>
<div class="dfoot">Team Dooms · github: paytm-bharosa</div>`;

// Actions per scene: [secondsFromSceneStart, code run in the page]
const ACTIONS = {
  intro: [[0, `__demo.card(${JSON.stringify(INTRO_CARD)})`]],
  overview: [
    [0, `__demo.hideCard()`],
    [3.2, `__demo.point('.pane.merchant h2', '', {click:false, ring:2600})`],
    [7.4, `__demo.point('.phone', '', {click:false, ring:2600})`],
    [10.6, `__demo.point('#scoreTable', '', {click:false, ring:3000})`],
  ],
  s1: [
    [1.2, `__demo.point('#micBtn', '', {click:false, ring:3500})`],
    [5.0, `__demo.type('#entryText', 'Sunita tai che 320 rupaye udhaar, doodh ani atta', 45)`],
    [8.6, `__demo.point('#entryForm button', 'Add')`],
    [9.4, `__demo.mark(1)`],
    [12.5, `__demo.point('#sbScreen', '', {click:false, ring:3500})`],
    [17.0, `__demo.point('#ledger', '', {click:false, ring:2500})`],
  ],
  s2: [
    [1.4, `__demo.point('#phoneBody button', 'Confirm')`],
    [2.2, `__demo.mark(2)`],
    [8.0, `__demo.point('#consents', '', {click:false, ring:3000})`],
  ],
  s3: [
    [2.0, `__demo.point('[data-upi]', 'Sunita pays')`],
    [2.8, `__demo.mark(3)`],
    [8.5, `__demo.point('#ledger', '', {click:false, ring:3000})`],
  ],
  s3b: [[0.8, `__demo.point('[data-upi]', 'Walk-in stranger')`], [3.5, `__demo.point('#sbScreen', '', {click:false, ring:2500})`]],
  s4: [
    [1.5, `__demo.point('#scoreTable tr', 'Imran', {click:false, ring:2500})`],
    [6.0, `__demo.point('#sampleImg', '', {click:false, ring:2500})`],
    [8.6, `__demo.point('#demoScript button', 'Import old')`],
    [13.0, `__demo.point('#phoneBody button', 'Yes, correct')`],
  ],
  s5: [
    [0.8, `__demo.point('#demoScript button', 'Score')`],
    [4.6, `__demo.point('#custDetail', '', {click:false, ring:3500})`],
    [9.6, `__demo.point('#phoneBody button', 'View KFS')`],
    [16.5, `__demo.point('#kfsAgree')`],
    [20.6, `__demo.point('#kfsOk')`],
  ],
  s6: [
    [0.8, `__demo.point('#demoScript button', 'Udhaar paid')`],
    [5.2, `__demo.point('#phoneBody button', 'Pay now with Postpaid')`],
    [9.5, `__demo.point('#phoneFoot', '', {click:false, ring:4000})`],
  ],
  s7: [
    [1.0, `__demo.point('#demoScript button', 'Fraud ring')`],
    [4.5, `__demo.point('#graph', '', {click:false, ring:6000})`],
    [11.5, `__demo.point('#scoreTable', '', {click:false, ring:3500})`],
    [15.5, `__demo.point('#flags', '', {click:false, ring:3500})`],
  ],
  outro: [[0, `__demo.hideCaption()`], [0.2, `__demo.card(${JSON.stringify(OUTRO_CARD)})`]],
};

// ---------- Run ----------
await fetch(`${APP}/api/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1.2, mobile: false });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('DOMContentLoaded', () => { ${OVERLAY}; });` });
await send('Page.navigate', { url: APP });
for (let i = 0; i < 100; i++) {
  await sleep(200);
  if (await js(`typeof __demo === 'object' && !!document.querySelector('#scoreTable tr')`).catch(() => false)) break;
}
await sleep(1500);
await js(`__demo.card(${JSON.stringify(INTRO_CARD)})`);
await sleep(800);
await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
await sleep(700);

const timeline = [];
for (const sc of scenes) {
  const wav = path.join(audioDir, `${sc.id}.wav`);
  const audio = probe(wav);
  const acts = ACTIONS[sc.id] || [];
  const len = Math.max(audio + 1.0, (acts.at(-1)?.[0] || 0) + 2.5);
  const start = Date.now() / 1000;
  timeline.push({ id: sc.id, start, audioAt: start + 0.35, wav });
  // captions: one sentence at a time, timed by character share of the voiceover
  const sentences = sc.say.match(/[^.!?:]+[.!?:]+/g)?.map((s) => s.trim()) || [sc.say];
  const total = sentences.reduce((a, s) => a + s.length, 0);
  const durs = sentences.map((s) => (s.length / total) * audio);
  const showCap = sc.id !== 'intro' && sc.id !== 'outro';
  if (showCap) await js(`window.scrollTo({ top: 0, behavior: 'smooth' }); null`);
  if (showCap) await js(`__demo.caption(${JSON.stringify(sc.title)}, ${JSON.stringify(sentences)}, ${JSON.stringify(durs)}); null`);
  for (const [at, code] of acts) {
    const wait = start + at - Date.now() / 1000;
    if (wait > 0) await sleep(wait * 1000);
    try { await js(code); } catch (e) { console.error(`[${sc.id}] ${e.message}`); }
  }
  const rest = start + len - Date.now() / 1000;
  if (rest > 0) await sleep(rest * 1000);
  console.log(`${sc.id}: ${len.toFixed(1)}s`);
}
const end = Date.now() / 1000;
await send('Page.stopScreencast');
await sleep(300);
ws.close();
edge.kill();

// ---------- Assemble ----------
const t0 = frames[0].t;
let list = '';
frames.forEach((f, i) => {
  const next = i + 1 < frames.length ? frames[i + 1].t : end;
  list += `file '${f.file.replace(/\\/g, '/')}'\nduration ${Math.max(next - f.t, 0.001).toFixed(4)}\n`;
});
list += `file '${frames.at(-1).file.replace(/\\/g, '/')}'\n`;
fs.writeFileSync(path.join(workDir, 'frames.txt'), list);
const total = end - t0;
const args = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(workDir, 'frames.txt')];
timeline.forEach((s) => args.push('-i', s.wav));
const delays = timeline.map((s, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round((s.audioAt - t0) * 1000)}:all=1[a${i}]`).join(';');
const mix = timeline.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${timeline.length}:normalize=0,apad[aout]`;
args.push('-filter_complex', `[0:v]fps=30,scale=1920:1080:flags=lanczos,format=yuv420p[vout];${delays};${mix}`,
  '-map', '[vout]', '-map', '[aout]', '-t', total.toFixed(2),
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outFile);
execFileSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`frames: ${frames.length}, duration: ${total.toFixed(1)}s → ${outFile}`);
