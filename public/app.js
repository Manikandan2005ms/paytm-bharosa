// Paytm Bharosa – demo UI (vanilla JS, no build step)
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const inr = (n) => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const ago = (t) => {
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};
const MERCHANT = 'm1';

let S = null;
let phoneCustomer = 'c1';
let consoleCustomer = 'c1';
let muted = false;
const spoken = new Set();
const seenMsgs = new Set();
let firstLoad = true;
const doneSteps = new Set();

async function api(path, body) {
  const r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { data: j });
  return j;
}

async function refresh() {
  S = await api('/api/state');
  if (firstLoad) {
    S.announcements.forEach((a) => spoken.add(a.id));
    S.messages.forEach((m) => seenMsgs.add(m.id));
    firstLoad = false;
  }
  // follow the customer who just received an actionable message
  for (const m of S.messages) {
    if (!seenMsgs.has(m.id)) {
      seenMsgs.add(m.id);
      if (m.actions?.length) phoneCustomer = m.customerId;
    }
  }
  render();
  speakNew();
}

// ---------- Soundbox voice ----------
function speakNew() {
  for (const a of S.announcements) {
    if (spoken.has(a.id)) continue;
    spoken.add(a.id);
    const screen = $('sbScreen');
    screen.textContent = a.text;
    screen.classList.add('flash');
    setTimeout(() => screen.classList.remove('flash'), 900);
    if (!muted && 'speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(a.text);
      const lang = { mr: 'mr-IN', hi: 'hi-IN', en: 'en-IN' }[a.lang] || 'hi-IN';
      const voices = speechSynthesis.getVoices();
      u.voice = voices.find((v) => v.lang === lang) || voices.find((v) => v.lang === 'hi-IN') || null;
      u.lang = u.voice?.lang || lang;
      u.rate = 0.95;
      speechSynthesis.speak(u);
    }
  }
}

// ---------- Speech recognition ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
$('micBtn').addEventListener('click', () => {
  if (!SR) {
    $('sbScreen').textContent = 'Speech input not supported in this browser – type below';
    return;
  }
  if (rec) {
    rec.stop();
    return;
  }
  rec = new SR();
  rec.lang = $('langSel').value;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  $('micBtn').classList.add('listening');
  $('micBtn').textContent = '● Listening… tap to stop';
  let finalText = '';
  rec.onresult = (e) => {
    const t = [...e.results].map((r) => r[0].transcript).join(' ');
    $('sbScreen').textContent = '🎙 ' + t;
    if (e.results[e.results.length - 1].isFinal) finalText = t;
  };
  rec.onerror = (e) => ($('sbScreen').textContent = 'Mic error: ' + e.error + ' – type below');
  rec.onend = async () => {
    $('micBtn').classList.remove('listening');
    $('micBtn').textContent = '🎙️ Speak';
    rec = null;
    if (finalText) await submitEntry(finalText);
  };
  rec.start();
});

async function submitEntry(text) {
  $('sbScreen').textContent = '⏳ ' + text;
  try {
    await api('/api/entry', { merchantId: MERCHANT, text });
  } catch (err) {
    $('sbScreen').textContent = '⚠ ' + err.message;
  }
}

$('entryForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = $('entryText').value.trim();
  if (!t) return;
  $('entryText').value = '';
  await submitEntry(t);
});
$('sampleChips').addEventListener('click', (e) => {
  if (e.target.tagName === 'BUTTON') submitEntry(e.target.textContent);
});

// ---------- UPI ----------
$('upiForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/upi', { merchantId: MERCHANT, payerName: $('upiName').value, vpa: $('upiVpa').value, amount: Number($('upiAmt').value) });
});
document.querySelectorAll('[data-upi]').forEach((b) =>
  b.addEventListener('click', async () => {
    const p = JSON.parse(b.dataset.upi);
    $('upiName').value = p.payerName;
    $('upiVpa').value = p.vpa;
    $('upiAmt').value = p.amount;
    await api('/api/upi', { merchantId: MERCHANT, ...p });
  }),
);

// ---------- Import ----------
$('importSampleBtn').addEventListener('click', async () => {
  $('importNote').textContent = 'Reading page…';
  const r = await api('/api/import', { merchantId: MERCHANT, customerId: $('importCust').value });
  $('importNote').textContent = `${r.rows.length} rows read (${r.engine}). Customer must confirm on their phone.`;
});
$('importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  $('importNote').textContent = 'Reading photo with AI…';
  const b64 = await new Promise((res) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1]);
    fr.readAsDataURL(f);
  });
  const r = await api('/api/import', { merchantId: MERCHANT, customerId: $('importCust').value, imageBase64: b64, mediaType: f.type });
  $('importNote').textContent = r.engine === 'offline'
    ? `Offline mode: showing the sample extraction (${r.rows.length} rows). Set ANTHROPIC_API_KEY to read real photos.`
    : `${r.rows.length} rows read by ${r.engine}. Customer must confirm on their phone.`;
  e.target.value = '';
});

// ---------- Console actions ----------
$('fraudBtn').addEventListener('click', () => api('/api/fraud/simulate', {}));
$('resetBtn').addEventListener('click', async () => {
  doneSteps.clear();
  phoneCustomer = 'c1';
  consoleCustomer = 'c1';
  await api('/api/reset', {});
});
$('muteBtn').addEventListener('click', () => {
  muted = !muted;
  $('muteBtn').textContent = muted ? '🔇 Voice off' : '🔊 Voice on';
  if (muted) speechSynthesis?.cancel();
});

// ---------- Phone actions ----------
async function phoneAction(msgId, action, extra = {}) {
  const msg = S.messages.find((m) => m.id === msgId);
  if (msg?.kind === 'offer' && action === 'accept') return showKfs(msg);
  await api(`/api/messages/${msgId}/action`, { action, ...extra });
}

function showKfs(msg) {
  const LABELS = { lender: 'Lender (regulated entity)', lsp: 'Lending Service Provider', product: 'Product', sanctionedLimit: 'Sanctioned limit', interestFreePeriod: 'Interest-free period', annualPercentageRate: 'Annual Percentage Rate (APR)', lateFee: 'Late fee', coolingOffPeriod: 'Cooling-off period', recovery: 'Recovery', bureauReporting: 'Credit bureau reporting', grievanceOfficer: 'Grievance redressal', dataUse: 'Use of your data', customer: 'Borrower' };
  const rows = Object.entries(msg.kfs).map(([k, v]) => `<tr><td>${esc(LABELS[k] || k)}</td><td>${esc(typeof v === 'number' ? inr(v) : v)}</td></tr>`).join('');
  $('modalBox').innerHTML = `<h3>Key Fact Statement</h3><p class="muted">Shown before sanction, as required by the RBI Digital Lending Directions.</p><table class="kfs">${rows}</table>
    <label style="display:block;margin-top:8px"><input type="checkbox" id="kfsAgree"> I have read the KFS and agree. I consent to my khata history being used for this credit evaluation.</label>
    <div class="modal-actions"><button class="ghost" style="color:#333;border-color:#ccc" id="kfsCancel">Cancel</button><button id="kfsOk" disabled>Accept Postpaid ${inr(msg.limit)}</button></div>`;
  $('modal').classList.remove('hidden');
  $('kfsAgree').onchange = (e) => ($('kfsOk').disabled = !e.target.checked);
  $('kfsCancel').onclick = () => $('modal').classList.add('hidden');
  $('kfsOk').onclick = async () => {
    $('modal').classList.add('hidden');
    await api(`/api/messages/${msg.id}/action`, { action: 'accept' });
  };
}

// ---------- Demo script ----------
const STEPS = {
  1: async () => submitEntry('Sunita tai che 320 rupaye udhaar, doodh ani atta'),
  2: async () => {
    const m = [...S.messages].reverse().find((x) => x.customerId === 'c1' && x.kind === 'confirm_request' && !x.done);
    phoneCustomer = 'c1';
    if (m) await phoneAction(m.id, 'confirm');
    else render();
  },
  3: async () => api('/api/upi', { merchantId: MERCHANT, payerName: 'SUNITA SANJAY PATIL', vpa: '', amount: 200 }),
  4: async () => {
    $('importCust').value = 'c3';
    consoleCustomer = 'c3';
    await api('/api/import', { merchantId: MERCHANT, customerId: 'c3' });
  },
  5: async () => {
    consoleCustomer = 'c3';
    phoneCustomer = 'c3';
    const r = await api('/api/offer/c3', {});
    if (!r.eligible) alert('Not eligible yet: ' + r.reasons.join('; ') + '\n(Do step ④ and confirm the import on the phone first.)');
  },
  6: async () => submitEntry('Imran bhai ka 180 likh do, bread aur eggs'),
  7: async () => api('/api/fraud/simulate', {}),
};
$('demoScript').addEventListener('click', async (e) => {
  const step = e.target.dataset?.step;
  if (!step) return;
  await STEPS[step]();
  doneSteps.add(step);
  e.target.classList.add('done');
});

// ---------- Rendering ----------
function render() {
  const ai = S.ai;
  $('aiBadge').textContent = ai.live ? `AI: Claude · ${ai.model}` : 'AI: offline rules engine';
  $('aiBadge').classList.toggle('live', ai.live);
  document.querySelectorAll('#demoScript button').forEach((b) => b.classList.toggle('done', doneSteps.has(b.dataset.step)));
  renderMerchant();
  renderPhone();
  renderConsole();
}

function statusChip(e) {
  if (e.status === 'pending') return '<span class="st pending">awaiting customer ✅</span>';
  if (e.status === 'disputed') return '<span class="st disputed">disputed</span>';
  if (e.settlements.some((s) => s.via === 'postpaid')) return '<span class="st postpaid">paid · Postpaid</span>';
  if (e.due === 0) return `<span class="st paid">paid · ${esc(e.settlements.at(-1)?.via || '')}</span>`;
  if (e.paidAmount > 0) return `<span class="st confirmed">part-paid</span>`;
  return '<span class="st confirmed">confirmed</span>';
}

function renderMerchant() {
  const m = S.merchants.find((x) => x.id === MERCHANT);
  $('merchantName').textContent = `${m.name}, ${m.city}`;
  $('receivables').textContent = `Udhaar outstanding ${inr(m.receivables)}`;
  const rows = S.entries.filter((e) => e.merchantId === MERCHANT).slice(0, 40);
  $('ledger').innerHTML = `<table>${rows
    .map((e) => `<tr class="${Date.now() - e.createdAt < 60000 ? 'new' : ''}"><td><b>${esc(e.customerName)}</b><div class="src">${esc(e.items?.join(', ') || '')} · ${esc(e.source)}${e.engine ? ' · ' + esc(e.engine) : ''}</div></td><td>${inr(e.amount)}${e.due && e.due !== e.amount ? `<div class="src">due ${inr(e.due)}</div>` : ''}</td><td>${statusChip(e)}<div class="src">${ago(e.createdAt)}</div></td></tr>`)
    .join('')}</table>`;
  const o = m.loanOffer;
  $('loanCard').innerHTML = `<h3>💼 Working-capital offer for the shop</h3><div class="amt">${inr(o.offerAmount)}</div>
    <div class="small-text muted">${esc(o.rationale)} · digital repayment share ${Math.round(o.digitalRepaymentShare * 100)}% · ${o.tenureMonths} months · ${esc(o.lender)}</div>`;
  const sel = $('importCust');
  const cur = sel.value || 'c3';
  sel.innerHTML = S.customers.filter((c) => !c.synthetic).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  sel.value = cur;
}

function renderPhone() {
  const custs = S.customers.filter((c) => !c.synthetic);
  if (!custs.find((c) => c.id === phoneCustomer)) phoneCustomer = 'c1';
  $('custTabs').innerHTML = custs
    .map((c) => {
      const pending = S.messages.some((m) => m.customerId === c.id && m.actions?.length && !m.done);
      return `<button data-c="${c.id}" class="${c.id === phoneCustomer ? 'active' : ''}">${esc(c.name)}${pending ? '<span class="dot"></span>' : ''}</button>`;
    })
    .join('');
  $('custTabs').querySelectorAll('button').forEach((b) => (b.onclick = () => ((phoneCustomer = b.dataset.c), renderPhone())));
  const c = S.customers.find((x) => x.id === phoneCustomer);
  $('phoneHead').innerHTML = `<div class="who">${esc(c.name)}</div><div class="sub">Paytm · ${esc(c.vpa || 'new user')} · ${({ mr: 'मराठी', hi: 'हिंदी' })[c.language] || c.language}</div>`;
  const msgs = S.messages.filter((m) => m.customerId === c.id);
  const merchantName = (id) => S.merchants.find((m) => m.id === id)?.name || 'Paytm';
  $('phoneBody').innerHTML = msgs.length
    ? msgs
        .map((m) => {
          const actions = !m.done && m.actions?.length
            ? `<div class="actions">${m.actions.map((a, i) => `<button data-msg="${m.id}" data-act="${a.id}" data-part="${a.part ? 1 : ''}">${esc(a.label)}</button>`).join('')}</div>`
            : m.answer ? `<div class="answered">✓ ${esc(m.answer.replace('_', ' '))}</div>` : '';
          return `<div class="bubble ${m.kind}"><div class="from">${esc(m.kind === 'offer' ? 'Paytm Postpaid' : merchantName(m.merchantId))}</div>${esc(m.text)}${actions}<div class="time">${ago(m.at)}</div></div>`;
        })
        .join('')
    : '<div class="muted" style="text-align:center;margin-top:40px">No messages yet</div>';
  $('phoneBody').querySelectorAll('button[data-msg]').forEach((b) => (b.onclick = () => phoneAction(b.dataset.msg, b.dataset.act, b.dataset.part ? { part: true } : {})));
  $('phoneBody').scrollTop = $('phoneBody').scrollHeight;
  const line = c.creditLine;
  $('phoneFoot').innerHTML = `${line ? `<div class="credit-card"><b>Paytm Postpaid</b> · ${esc(line.lender)}<br>Available ${inr(line.limit - line.used)} of ${inr(line.limit)} · bureau ref ${esc(line.bureauRef)}</div>` : ''}
    <div class="foot-row"><span>Khata due: <b>${inr(c.dues)}</b> ${Object.keys(c.duesByMerchant).length > 1 ? `<span class="muted">(${Object.keys(c.duesByMerchant).length} shops)</span>` : ''}</span>
    ${c.consentActive ? `<button class="linkish" id="revokeBtn">Revoke data consent</button>` : '<span class="muted">consent revoked</span>'}</div>`;
  const rb = $('revokeBtn');
  if (rb) rb.onclick = () => confirm(`Revoke ${c.name}'s consent? Their ledger will no longer be used for credit evaluation.`) && api(`/api/consent/${c.id}/revoke`, {});
}

function gaugeColor(score) {
  return score >= 720 ? 'var(--ok)' : score >= 600 ? 'var(--warn)' : 'var(--bad)';
}

function renderConsole() {
  const custs = S.customers;
  $('scoreTable').innerHTML = `<tr><th>Customer</th><th>Khata due</th><th>Bharosa Score</th><th>Postpaid</th></tr>${custs
    .map((c) => {
      const s = c.score;
      const flagged = S.fraudFlags.some((f) => f.severity === 'high' && (f.customers || []).includes(c.id));
      return `<tr data-c="${c.id}" class="${c.id === consoleCustomer ? 'sel' : ''}"><td>${flagged ? '🚩 ' : ''}${esc(c.name)}</td><td>${inr(c.dues)}</td>
        <td>${s ? `<span class="gauge"><i style="width:${((s.score - 300) / 6).toFixed(0)}%;background:${gaugeColor(s.score)}"></i></span><b>${s.score}</b> <span class="muted">${s.band}</span>` : '<span class="muted">no consented data</span>'}</td>
        <td class="elig ${c.decision.eligible ? 'yes' : 'no'}">${flagged ? '🚫 fraud review' : c.creditLine ? '💳 active' : c.decision.eligible ? `✓ ${inr(c.decision.limit)}` : '—'}</td></tr>`;
    })
    .join('')}`;
  $('scoreTable').querySelectorAll('tr[data-c]').forEach((tr) => (tr.onclick = () => ((consoleCustomer = tr.dataset.c), renderConsole())));

  const c = custs.find((x) => x.id === consoleCustomer) || custs[0];
  const s = c.score;
  const f = c.features;
  $('custDetail').innerHTML = `<div class="card-head"><b>${esc(c.name)}</b><span class="pill">${s ? `Score ${s.score} · ${s.band} · PD ${(s.pd * 100).toFixed(1)}%` : 'No score'}</span></div>
    ${s ? `<div class="grid2"><div><span class="muted">Why trusted</span><ul class="reasons good">${s.strengths.map((r) => `<li>${esc(r.praise)} <span class="muted">(${esc(r.label)}: ${esc(r.value)})</span></li>`).join('') || '<li class="muted">—</li>'}</ul></div>
    <div><span class="muted">Watch-outs</span><ul class="reasons bad">${s.risks.map((r) => `<li>${esc(r.label)} <span class="muted">(${esc(r.value)})</span></li>`).join('') || '<li class="muted">none</li>'}</ul></div></div>` : ''}
    ${f ? `<div class="small-text muted">History ${f.tenure_months} mo · ${f._meta.confirmedEntries} confirmed entries · on-time ${Math.round(f.on_time_rate * 100)}% · avg repay ${f.avg_repay_days}d · UPI repay ${Math.round(f.upi_repay_share * 100)}% · shops owed ${f.shops_owing}</div>` : ''}
    <div class="small-text" style="margin-top:4px">${c.decision.eligible ? `<b style="color:var(--ok)">Eligible for Postpaid ${inr(c.decision.limit)}</b> (lender policy: score ≥ ${S.policy.minScore}, ≥ ${S.policy.minTenureMonths} mo, ≥ ${S.policy.minConfirmedEntries} confirmed entries, ≤ ${S.policy.maxShopsOwing} shops owed)` : `<b>Not yet eligible:</b> ${esc(c.decision.reasons.join('; '))}`}</div>
    <div class="detail-actions"><button id="offerBtn" ${c.decision.eligible && !c.creditLine ? '' : 'disabled'}>Send Postpaid offer</button><button id="remindBtn" class="ghost" style="color:var(--navy);border-color:#b9cde6" ${c.duesByMerchant[MERCHANT] ? '' : 'disabled'}>Send polite reminder</button></div>`;
  const ob = $('offerBtn');
  if (ob) ob.onclick = async () => ((phoneCustomer = c.id), api(`/api/offer/${c.id}`, {}));
  const rb = $('remindBtn');
  if (rb) rb.onclick = async () => ((phoneCustomer = c.id), api('/api/remind', { customerId: c.id, merchantId: MERCHANT }));

  renderGraph();
  $('flags').innerHTML = S.fraudFlags.map((fl) => `<li class="${fl.severity}"><b>${esc(fl.rule)}</b> · ${esc(fl.text)}</li>`).join('') || '<li class="muted">No flags</li>';

  const mm = S.modelMetrics;
  const fair = Object.entries(mm.fairness.gender).map(([g, v]) => `${g}: ${Math.round(v.approvalRate * 100)}%`).join(' · ');
  const lang = Object.entries(mm.fairness.language).map(([g, v]) => `${g} ${Math.round(v.approvalRate * 100)}%`).join(' · ');
  $('modelCard').innerHTML = `Logistic regression, 10 behavioural features<br>AUC <b>${mm.auc.toFixed(3)}</b> on ${mm.testSize} holdout · base default ${(mm.baseDefaultRate * 100).toFixed(1)}%<br>Approval by gender: ${fair}<br>By language: ${lang}<br>Gender/language are <b>not</b> model inputs (bias test only)<br><span class="muted">${esc(mm.note)}</span>`;

  $('consents').innerHTML = S.consents.slice(0, 14).map((x) => `<li><span class="t">${ago(x.at)}</span>${esc(x.customerName)} → ${esc(x.merchantName)} · ${esc(x.purposes.join(' + '))} · ${esc(x.language)}${x.revokedAt ? ' · <b style="color:var(--bad)">revoked</b>' : ''}</li>`).join('');
  $('activity').innerHTML = S.activity.map((a) => `<li class="${a.kind}"><span class="t">${ago(a.at)}</span>${esc(a.text)}</li>`).join('');
  $('aiLog').innerHTML = S.aiLog.map((a) => `<li><span class="t">${ago(a.at)}</span>${esc(a.task)} · ${esc(a.engine)} · ${a.ms}ms ${a.ok ? '✓' : '✗ ' + esc(a.error || '')}</li>`).join('') || '<li class="muted">No AI calls yet</li>';
}

function renderGraph() {
  const g = S.graph;
  const W = 460;
  const H = 260;
  const merchants = g.nodes.filter((n) => n.kind === 'merchant');
  const customers = g.nodes.filter((n) => n.kind === 'customer');
  const pos = {};
  merchants.forEach((n, i) => {
    const a = (i / merchants.length) * Math.PI * 2 - Math.PI / 2;
    pos[n.id] = [W / 2 + Math.cos(a) * 70, H / 2 + Math.sin(a) * 52];
  });
  customers.forEach((n, i) => {
    const a = (i / customers.length) * Math.PI * 2 - Math.PI / 2 + 0.3;
    pos[n.id] = [W / 2 + Math.cos(a) * 195, H / 2 + Math.sin(a) * 105];
  });
  const color = (n) => (n.risk === 'high' ? '#d63b3b' : n.risk === 'watch' ? '#e08a00' : n.kind === 'merchant' ? '#002e6e' : '#00baf2');
  const edges = g.edges
    .filter((e) => pos[e.source] && pos[e.target])
    .map((e) => {
      const [x1, y1] = pos[e.source];
      const [x2, y2] = pos[e.target];
      const w = Math.min(5, 0.6 + Math.log10(1 + e.volume) / 1.2);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${e.due > 0 ? '#9fb7d6' : '#d6e0ec'}" stroke-width="${w.toFixed(1)}"/>`;
    })
    .join('');
  const dev = g.deviceEdges
    .filter((e) => pos[e.source] && pos[e.target])
    .map((e) => {
      const [x1, y1] = pos[e.source];
      const [x2, y2] = pos[e.target];
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#d63b3b" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    })
    .join('');
  const nodes = g.nodes
    .map((n) => {
      const [x, y] = pos[n.id];
      const r = n.kind === 'merchant' ? 9 : 6;
      const label = n.kind === 'merchant' ? n.label.split(' ')[0] : n.label.split(' ')[0];
      return `<g><circle cx="${x}" cy="${y}" r="${r}" fill="${color(n)}" stroke="#fff" stroke-width="1.5"/><text x="${x}" y="${y + r + 10}" font-size="9" text-anchor="middle" fill="#334">${esc(label)}</text></g>`;
    })
    .join('');
  $('graph').innerHTML = `${edges}${dev}${nodes}<text x="6" y="12" font-size="9" fill="#6b7a90">● shop  ● customer  ● watch  ● high risk  - - shared device</text>`;
}

// ---------- boot ----------
const es = new EventSource('/api/events');
let pending = null;
es.addEventListener('changed', () => {
  clearTimeout(pending);
  pending = setTimeout(refresh, 60);
});
setInterval(() => S && render(), 15000); // keep "x ago" labels fresh
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => {};
