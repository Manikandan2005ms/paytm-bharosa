// Paytm Bharosa – prototype server (Team Dooms)
// Run: npm install && npm start  →  http://localhost:3000
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiStatus, collectionsMessage, confirmMessage, offlineLedgerSample, parseEntry, readLedgerImage, reconcileTieBreak } from './lib/ai.js';
import { keyFactStatement, LENDER, merchantLoanOffer, POLICY, postpaidDecision } from './lib/credit.js';
import { buildGraph, detectFraud } from './lib/fraud.js';
import { applyPayment, rankCandidates } from './lib/reconcile.js';
import { scoreCustomer, trainModel } from './lib/score.js';
import { createState, customerById, customerDues, customerFeatures, merchantById, newId, outstanding } from './lib/store.js';
import { aliasScore, spokenName } from './lib/text.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(here, 'public')));

const model = trainModel();
let state = createState();

// ---------- live updates (Server-Sent Events) ----------
const clients = new Set();
let version = 0;
function changed() {
  version++;
  for (const res of clients) res.write(`event: changed\ndata: ${version}\n\n`);
}
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write(`event: changed\ndata: ${version}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

// ---------- helpers ----------
const aiLog = (e) => state.aiLog.unshift({ ...e, at: Date.now() }) && state.aiLog.splice(30);
const activity = (text, kind = 'info') => state.activity.unshift({ id: newId('a'), text, kind, at: Date.now() }) && state.activity.splice(60);
const announce = (text, lang, kind = 'info') => state.announcements.push({ id: newId('s'), text, lang, kind, at: Date.now() });
const message = (customerId, msg) => {
  const m = { id: newId('msg'), customerId, at: Date.now(), actions: [], done: false, ...msg };
  state.messages.push(m);
  return m;
};

// lang: 'en' for the lender console; the customer's language for customer-facing text
function scoreFor(customerId, lang = 'en') {
  const c = customerById(state, customerId);
  const f = customerFeatures(state, customerId);
  if (!f) return { features: null, scored: null, decision: { eligible: false, reasons: ['No consented ledger history'] } };
  const { _meta, ...x } = f;
  const scored = scoreCustomer(model, x, lang);
  const decision = postpaidDecision(scored, f, state.fraudFlags, customerId);
  return { features: f, scored, decision };
}

function refreshFraud() {
  state.fraudFlags = detectFraud(state);
}

function snapshot() {
  refreshFraud();
  const customers = state.customers.map((c) => {
    const s = scoreFor(c.id);
    const duesByMerchant = Object.fromEntries(state.merchants.map((m) => [m.id, customerDues(state, c.id, m.id)]).filter(([, v]) => v > 0));
    return {
      ...c,
      dues: customerDues(state, c.id),
      duesByMerchant,
      features: s.features,
      score: s.scored && { score: s.scored.score, band: s.scored.band, pd: +s.scored.pd.toFixed(3), strengths: s.scored.explanation.strengths, risks: s.scored.explanation.risks },
      decision: s.decision,
      creditLine: state.creditLines.find((l) => l.customerId === c.id && l.status === 'active') || null,
      consentActive: state.consents.some((x) => x.customerId === c.id && !x.revokedAt),
    };
  });
  const name = (id) => customerById(state, id)?.name || id;
  return {
    version,
    ai: aiStatus(),
    modelMetrics: model.metrics,
    policy: POLICY,
    lender: LENDER,
    merchants: state.merchants.map((m) => ({
      ...m,
      receivables: state.entries.filter((e) => e.merchantId === m.id).reduce((s, e) => s + outstanding(e), 0),
      loanOffer: merchantLoanOffer(state, m.id, (cid) => scoreFor(cid).scored?.score),
    })),
    customers,
    entries: [...state.entries].sort((a, b) => b.createdAt - a.createdAt).slice(0, 80).map((e) => ({ ...e, customerName: name(e.customerId), due: outstanding(e) })),
    messages: state.messages,
    announcements: state.announcements.slice(-12),
    fraudFlags: state.fraudFlags,
    graph: buildGraph(state, state.fraudFlags),
    consents: state.consents.slice(-25).reverse().map((c) => ({ ...c, customerName: name(c.customerId), merchantName: merchantById(state, c.merchantId)?.name })),
    creditLines: state.creditLines,
    activity: state.activity.slice(0, 25),
    aiLog: state.aiLog.slice(0, 12),
  };
}

app.get('/api/state', (req, res) => res.json(snapshot()));

// Sample handwritten bahi-khata page (rows match the offline extraction exactly)
app.get('/sample-bahi-khata.svg', (req, res) => {
  const rows = offlineLedgerSample('Imran Shaikh').rows;
  const lines = rows
    .map((r, i) => {
      const y = 92 + i * 21;
      const tilt = ((i * 37) % 7) - 3;
      const [yy, mm, dd] = r.date.split('-');
      return `<g transform="rotate(${tilt / 10} 200 ${y})"><text x="22" y="${y}">${Number(dd)}/${Number(mm)}/${yy.slice(2)}</text><text x="96" y="${y}">${r.type === 'credit' ? 'किराना सामान' : 'जमा'}</text><text x="250" y="${y}" fill="#8b1a1a">${r.type === 'credit' ? r.amount : ''}</text><text x="320" y="${y}" fill="#1a4d8b">${r.type === 'payment' ? r.amount : ''}</text></g>`;
    })
    .join('');
  const h = 110 + rows.length * 21;
  res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="${h}" viewBox="0 0 400 ${h}">
<rect width="400" height="${h}" fill="#fbf3d5"/>
${Array.from({ length: rows.length + 3 }, (_, i) => `<line x1="0" x2="400" y1="${76 + i * 21}" y2="${76 + i * 21}" stroke="#b9d3e8" stroke-width="1"/>`).join('')}
<line x1="88" x2="88" y1="0" y2="${h}" stroke="#d98080" stroke-width="1.2"/><line x1="240" x2="240" y1="50" y2="${h}" stroke="#d98080"/><line x1="310" x2="310" y1="50" y2="${h}" stroke="#d98080"/>
<g font-family="Segoe Print, Comic Sans MS, Nirmala UI, cursive" font-size="14" fill="#2a2a5a">
<text x="20" y="32" font-size="20">इमरान शेख – खाता</text><text x="260" y="32" font-size="13">शर्मा किराना</text>
<text x="22" y="66" font-size="12">तारीख</text><text x="96" y="66" font-size="12">विवरण</text><text x="250" y="66" font-size="12">उधार</text><text x="320" y="66" font-size="12">जमा</text>
${lines}</g></svg>`);
});

// ---------- 1. Voice / text udhaar entry ----------
app.post('/api/entry', async (req, res) => {
  const { merchantId = 'm1', text } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: 'text required' });
  const merchant = merchantById(state, merchantId);
  const parsed = await parseEntry({ text, merchant, customers: state.customers, log: aiLog });
  if (!parsed.amount || parsed.amount <= 0) {
    announce(parsed.language === 'mr' ? 'रक्कम समजली नाही, पुन्हा सांगा' : 'रकम समझ नहीं आई, फिर से बोलिए', parsed.language, 'warn');
    changed();
    return res.status(422).json({ error: 'Could not find an amount', parsed });
  }

  let customer = customerById(state, parsed.customer_id);
  if (!customer) {
    customer = { id: newId('c'), name: parsed.customer_name || 'New customer', aliases: [parsed.customer_name || ''], language: parsed.language, vpa: '', phone: 'new', device: `dev-${Date.now().toString(36)}`, gender: '?' };
    state.customers.push(customer);
    activity(`New customer created from voice: ${customer.name}`);
  }

  if (parsed.type === 'payment') {
    const r = applyPayment(state, { customerId: customer.id, merchantId, amount: parsed.amount, via: 'cash' });
    announce(parsed.soundbox_reply, parsed.language, 'payment');
    message(customer.id, { kind: 'receipt', merchantId, text: confirmMessage(customer.language, merchant.name, parsed.amount, [], 'payment') + ` (₹${customerDues(state, customer.id, merchantId)} बाकी / due)` });
    activity(`Cash repayment ₹${parsed.amount} from ${customer.name} recorded by voice (${r.touched.length} entries updated)`, 'payment');
    changed();
    return res.json({ parsed, customer, applied: r });
  }

  const entry = {
    id: newId('e'),
    merchantId,
    customerId: customer.id,
    amount: parsed.amount,
    type: 'credit',
    items: parsed.items,
    createdAt: Date.now(),
    status: 'pending',
    confirmedAt: null,
    confirmDevice: null,
    paidAmount: 0,
    settlements: [],
    settledAt: null,
    source: 'voice',
    utterance: text,
    language: parsed.language,
    engine: parsed._engine,
    confidence: parsed.confidence,
  };
  state.entries.push(entry);
  const line = state.creditLines.find((l) => l.customerId === customer.id && l.status === 'active');
  const actions = [
    { id: 'confirm', label: '✅ Confirm' },
    { id: 'dispute', label: '❌ Dispute' },
  ];
  if (line && line.limit - line.used >= entry.amount) actions.splice(1, 0, { id: 'confirm_postpaid', label: `💳 Pay now with Postpaid (₹${line.limit - line.used} left)` });
  message(customer.id, { kind: 'confirm_request', merchantId, entryId: entry.id, text: parsed.customer_message, actions });
  announce(parsed.soundbox_reply, parsed.language, 'entry');
  activity(`Voice entry: ₹${entry.amount} udhaar for ${customer.name} (${parsed.items.join(', ') || 'items n/a'}) · engine ${parsed._engine} · awaiting customer confirmation`, 'entry');
  changed();
  res.json({ parsed, entry, customer });
});

// ---------- 2. Customer phone actions (confirm / dispute / postpaid / offers / imports) ----------
app.post('/api/messages/:id/action', async (req, res) => {
  const msg = state.messages.find((m) => m.id === req.params.id);
  if (!msg) return res.status(404).json({ error: 'message not found' });
  if (msg.done) return res.status(409).json({ error: 'already answered' });
  const { action, device } = req.body || {};
  const customer = customerById(state, msg.customerId);
  const merchant = merchantById(state, msg.merchantId || 'm1');
  msg.done = true;
  msg.answer = action;

  const ensureConsent = () => {
    if (!state.consents.some((c) => c.customerId === customer.id && c.merchantId === merchant.id && !c.revokedAt)) {
      state.consents.push({ id: newId('cn'), customerId: customer.id, merchantId: merchant.id, purposes: ['ledger', 'credit_evaluation'], language: customer.language, channel: 'customer tap (in-app / WhatsApp)', at: Date.now(), revokedAt: null });
    }
  };

  if (msg.kind === 'confirm_request') {
    const entry = state.entries.find((e) => e.id === msg.entryId);
    if (action === 'dispute') {
      entry.status = 'disputed';
      announce(merchant.language === 'mr' ? `${spokenName(customer)} यांनी ₹${entry.amount} च्या नोंदीवर आक्षेप घेतला` : `${spokenName(customer)} ने ₹${entry.amount} की एंट्री पर आपत्ति की`, merchant.language, 'warn');
      activity(`${customer.name} disputed ₹${entry.amount} – routed to shopkeeper for review`, 'warn');
    } else {
      entry.status = 'confirmed';
      entry.confirmedAt = Date.now();
      entry.confirmDevice = device || customer.device;
      ensureConsent();
      if (action === 'confirm_postpaid') {
        const line = state.creditLines.find((l) => l.customerId === customer.id && l.status === 'active');
        line.used += entry.amount;
        line.transactions.push({ amount: entry.amount, merchantId: merchant.id, at: Date.now() });
        // Postpaid pays THIS purchase (not older dues): settle the entry directly
        entry.paidAmount = entry.amount;
        entry.settlements.push({ amount: entry.amount, via: 'postpaid', at: Date.now() });
        entry.settledAt = Date.now();
        announce(merchant.language === 'mr' ? `पेटीएम पोस्टपेडने ${entry.amount} रुपये मिळाले` : `पेटीएम पोस्टपेड से ${entry.amount} रुपये प्राप्त हुए`, merchant.language, 'payment');
        message(customer.id, { kind: 'info', merchantId: merchant.id, text: `💳 ₹${entry.amount} paid to ${merchant.name} via Paytm Postpaid (${LENDER}). Due in 30 days, interest-free. Available limit ₹${line.limit - line.used}. This builds your credit history.` });
        activity(`Udhaar converted to formal credit: ₹${entry.amount} for ${customer.name} paid by Postpaid · merchant settled instantly · bureau record updated`, 'credit');
      } else {
        activity(`${customer.name} confirmed ₹${entry.amount} (consent logged, device ${entry.confirmDevice})`, 'entry');
      }
    }
  } else if (msg.kind === 'import_confirm') {
    const pending = state.entries.filter((e) => e.importBatch === msg.batchId);
    if (action === 'confirm') {
      pending.forEach((e) => {
        e.status = 'confirmed';
        e.confirmedAt = Date.now();
        e.confirmDevice = device || customer.device;
      });
      ensureConsent();
      activity(`${customer.name} confirmed ${pending.length} imported bahi-khata entries – history now counts toward the Bharosa Score`, 'entry');
    } else {
      pending.forEach((e) => (e.status = 'disputed'));
      activity(`${customer.name} rejected the imported history`, 'warn');
    }
  } else if (msg.kind === 'offer') {
    if (action === 'accept') {
      state.creditLines = state.creditLines.filter((l) => l.customerId !== customer.id || l.status === 'active');
      state.creditLines.push({ id: newId('cl'), customerId: customer.id, lender: LENDER, limit: msg.limit, used: 0, status: 'active', kfsAcceptedAt: Date.now(), coolingOffUntil: Date.now() + 3 * 86400000, bureauRef: `BUR-${Math.random().toString(36).slice(2, 8).toUpperCase()}`, transactions: [] });
      message(customer.id, { kind: 'info', text: `🎉 Paytm Postpaid active. Limit ₹${msg.limit}. Use it at any Paytm QR – including your kirana. 3-day cooling-off: you can cancel free.` });
      activity(`${customer.name} accepted Postpaid ₹${msg.limit} after viewing KFS (${LENDER})`, 'credit');
    } else {
      activity(`${customer.name} declined the Postpaid offer`, 'info');
    }
  } else if (msg.kind === 'reminder' && action === 'pay') {
    const due = customerDues(state, customer.id, merchant.id);
    const amt = msg.partAmount && req.body.part ? msg.partAmount : due;
    await handleUpi({ merchantId: merchant.id, payerName: customer.name, vpa: customer.vpa, amount: amt });
  }
  changed();
  res.json({ ok: true });
});

// ---------- 3. UPI payment → automatic reconciliation ----------
async function handleUpi({ merchantId = 'm1', payerName, vpa, amount }) {
  const merchant = merchantById(state, merchantId);
  amount = Math.round(Number(amount));
  const ranked = rankCandidates(state, { merchantId, payerName, vpa, amount });
  let match = null;
  let method = 'none';
  if (ranked[0] && ranked[0].score >= 0.8 && (!ranked[1] || ranked[0].score - ranked[1].score >= 0.12)) {
    match = ranked[0];
    method = ranked[0].signals.vpaMatch ? 'vpa' : 'name+amount';
  } else if (ranked[0] && ranked[0].score >= 0.45) {
    if (ranked[0].signals.nameSim >= 0.5 || ranked[0].signals.vpaMatch) {
    const tb = await reconcileTieBreak({ payment: { payerName, vpa, amount }, candidates: ranked.slice(0, 4), log: aiLog });
    match = ranked.find((r) => r.customer_id === tb.customer_id) || null;
    method = `ai-tiebreak (${tb._engine}): ${tb.reason}`;
    }
  }
  const lang = merchant.language;
  state.payments.push({ id: newId('p'), merchantId, payerName, vpa, amount, at: Date.now(), matchedCustomerId: match?.customer_id || null, method });
  if (!match) {
    announce(lang === 'mr' ? `पेटीएमवर ${amount} रुपये मिळाले` : `पेटीएम पर ${amount} रुपये प्राप्त हुए`, lang, 'payment');
    activity(`UPI ₹${amount} from ${payerName || vpa} – no open udhaar matched (normal sale)`, 'payment');
    return { matched: false, ranked };
  }
  const r = applyPayment(state, { customerId: match.customer_id, merchantId, amount, via: 'upi' });
  const c = customerById(state, match.customer_id);
  const left = customerDues(state, c.id, merchantId);
  announce(lang === 'mr' ? `पेटीएमवर ${amount} रुपये मिळाले. ${spokenName(c)} यांची उधारी जमा. बाकी ${left} रुपये` : `पेटीएम पर ${amount} रुपये प्राप्त. ${spokenName(c)} का उधार जमा. बाकी ${left} रुपये`, lang, 'payment');
  message(c.id, { kind: 'receipt', merchantId, text: `🧾 ${merchant.name}: ₹${r.applied} received via UPI and adjusted against your khata. Remaining due: ₹${left}.` });
  activity(`UPI ₹${amount} auto-reconciled to ${c.name} (${method}, score ${match.score}) · ${r.touched.filter((t) => t.closed).length} entries closed · ₹${left} left`, 'payment');
  return { matched: true, match, method, applied: r, ranked };
}

app.post('/api/upi', async (req, res) => {
  const out = await handleUpi(req.body || {});
  changed();
  res.json(out);
});

// ---------- 4. Bahi-khata photo import ----------
app.post('/api/import', async (req, res) => {
  const { merchantId = 'm1', customerId = 'c3', imageBase64, mediaType = 'image/jpeg' } = req.body || {};
  const merchant = merchantById(state, merchantId);
  const customer = customerById(state, customerId);
  const result = imageBase64
    ? await readLedgerImage({ base64: imageBase64, mediaType, merchant, hintCustomer: customer?.name, log: aiLog })
    : { ...offlineLedgerSample(customer?.name), _engine: 'sample-page' };
  const batchId = newId('b');
  const rows = [...result.rows].filter((r) => r.amount > 0).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  let created = 0;
  for (const row of rows) {
    const target = customer || state.customers.map((c) => ({ c, s: aliasScore(row.customer_name, c.aliases) })).sort((a, b) => b.s - a.s)[0]?.c;
    if (!target) continue;
    const at = row.date ? new Date(row.date).getTime() + 12 * 3600000 : Date.now() - 30 * 86400000;
    if (row.type === 'payment') {
      applyPayment(state, { customerId: target.id, merchantId, amount: row.amount, via: 'cash', at });
    } else {
      state.entries.push({ id: newId('e'), merchantId, customerId: target.id, amount: row.amount, type: 'credit', items: [row.note || 'kirana'], createdAt: at, status: 'pending', confirmedAt: null, confirmDevice: null, paidAmount: 0, settlements: [], settledAt: null, source: 'import', importBatch: batchId, confidence: row.confidence });
      created++;
    }
  }
  const total = rows.filter((r) => r.type === 'credit').reduce((s, r) => s + r.amount, 0);
  if (customer) {
    message(customer.id, {
      kind: 'import_confirm',
      merchantId,
      batchId,
      text: customer.language === 'mr' ? `${merchant.name} ने जुन्या वहीतील ${created} नोंदी (एकूण ₹${total}) तुमच्या खात्यात जोडल्या. हा इतिहास बरोबर आहे का?` : `${merchant.name} ने पुरानी बही से ${created} एंट्री (कुल ₹${total}) आपके खाते में जोड़ीं. क्या यह इतिहास सही है?`,
      actions: [{ id: 'confirm', label: '✅ Yes, correct' }, { id: 'dispute', label: '❌ Not correct' }],
    });
  }
  announce(merchant.language === 'mr' ? `जुन्या वहीतून ${rows.length} नोंदी वाचल्या` : `पुरानी बही से ${rows.length} एंट्री पढ़ी गईं`, merchant.language, 'entry');
  activity(`Bahi-khata page read by ${result._engine}: ${rows.length} rows (${created} udhaar, ${rows.length - created} repayments) for ${customer?.name || 'multiple customers'} – awaiting customer confirmation`, 'entry');
  changed();
  res.json({ engine: result._engine, rows, created });
});

// ---------- 5. Credit offer (Postpaid) ----------
app.post('/api/offer/:customerId', (req, res) => {
  const customer = customerById(state, req.params.customerId);
  if (!customer) return res.status(404).json({ error: 'customer not found' });
  const s = scoreFor(customer.id, customer.language);
  if (!s.decision.eligible) {
    activity(`Postpaid check for ${customer.name}: not yet – ${s.decision.reasons.join('; ')}`, 'warn');
    changed();
    return res.json({ eligible: false, reasons: s.decision.reasons, score: s.scored?.score });
  }
  const kfs = keyFactStatement(customer, s.decision.limit);
  const strengths = s.scored.explanation.strengths.map((x) => x.praise).join(', ');
  message(customer.id, {
    kind: 'offer',
    limit: s.decision.limit,
    kfs,
    text: customer.language === 'mr'
      ? `तुमच्या दुकानदाराचा भरोसा आता पेटीएमचा भरोसा 🙏 तुम्हाला ₹${s.decision.limit} चे पेटीएम पोस्टपेड मिळू शकते – 30 दिवस बिनव्याजी. कारण: ${strengths}.`
      : `आपके दुकानदार का भरोसा अब पेटीएम का भरोसा 🙏 आपको ₹${s.decision.limit} का पेटीएम पोस्टपेड मिल सकता है – 30 दिन बिना ब्याज. कारण: ${strengths}.`,
    actions: [{ id: 'accept', label: '📄 View KFS & accept' }, { id: 'decline', label: 'Not now' }],
  });
  activity(`Postpaid offer ₹${s.decision.limit} sent to ${customer.name} (score ${s.scored.score}, lender ${LENDER})`, 'credit');
  changed();
  res.json({ eligible: true, limit: s.decision.limit, kfs, score: s.scored.score });
});

// ---------- 6. Vernacular collections reminder ----------
app.post('/api/remind', async (req, res) => {
  const { customerId, merchantId = 'm1' } = req.body || {};
  const customer = customerById(state, customerId);
  const merchant = merchantById(state, merchantId);
  const due = customerDues(state, customerId, merchantId);
  if (!due) return res.json({ skipped: 'nothing due' });
  const oldest = Math.min(...state.entries.filter((e) => e.customerId === customerId && e.merchantId === merchantId && outstanding(e) > 0).map((e) => e.createdAt));
  const daysOverdue = Math.round((Date.now() - oldest) / 86400000);
  const out = await collectionsMessage({ customer, merchant, due, daysOverdue, log: aiLog });
  const actions = [{ id: 'pay', label: `Pay ₹${due} via UPI` }];
  if (out.offer_part_payment && out.suggested_part_amount) actions.push({ id: 'pay', label: `Pay ₹${out.suggested_part_amount} now`, part: true });
  message(customerId, { kind: 'reminder', merchantId, text: out.message.replace('[PAY_LINK]', 'paytm.me/sharma-kirana'), actions, partAmount: out.suggested_part_amount });
  activity(`Polite reminder sent to ${customer.name} for ₹${due} (${daysOverdue}d) · engine ${out._engine}`, 'info');
  changed();
  res.json(out);
});

// ---------- 7. Consent revoke (DPDP) ----------
app.post('/api/consent/:customerId/revoke', (req, res) => {
  const now = Date.now();
  state.consents.filter((c) => c.customerId === req.params.customerId && !c.revokedAt).forEach((c) => (c.revokedAt = now));
  activity(`${customerById(state, req.params.customerId)?.name} revoked consent – ledger data no longer used for credit evaluation`, 'warn');
  changed();
  res.json({ ok: true });
});

// ---------- 8. Fraud-ring simulation ----------
app.post('/api/fraud/simulate', (req, res) => {
  const fakes = ['Sagar K', 'Vikas P', 'Amit S', 'Nilesh R', 'Pooja T'];
  const now = Date.now();
  fakes.forEach((name, i) => {
    const c = { id: newId('c'), name, aliases: [name], language: 'hi', vpa: '', phone: 'unverified', device: 'dev-x9-shared', gender: '?', synthetic: true };
    state.customers.push(c);
    for (let k = 0; k < 2; k++) {
      state.entries.push({ id: newId('e'), merchantId: 'm4', customerId: c.id, amount: [1500, 2000, 2500, 3000][(i + k) % 4], type: 'credit', items: ['misc'], createdAt: now - (20 - i * 3 - k) * 60000, status: 'confirmed', confirmedAt: now - (18 - i * 3) * 60000, confirmDevice: 'dev-x9-shared', paidAmount: 0, settlements: [], settledAt: null, source: 'voice' });
    }
    state.creditLines.push({ id: newId('cl'), customerId: c.id, status: 'requested_blocked', at: now });
  });
  activity('Simulated attack: Lucky General Store created 5 "customers" with ₹1.5–3k udhaar in 20 minutes, all confirmed from one phone, all requesting Postpaid', 'warn');
  changed();
  res.json({ ok: true });
});

app.post('/api/reset', (req, res) => {
  state = createState();
  activity('Demo reset');
  changed();
  res.json({ ok: true });
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  const ai = aiStatus();
  console.log(`Paytm Bharosa prototype → http://localhost:${PORT}`);
  console.log(`AI engine: ${ai.live ? `Claude (${ai.model})` : 'offline rules engine (set ANTHROPIC_API_KEY for live Claude)'}`);
  console.log(`Bharosa Score model: AUC ${model.metrics.auc.toFixed(3)} on synthetic holdout (n=${model.metrics.testSize})`);
});
