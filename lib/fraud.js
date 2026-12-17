// Graph-based fraud and over-leverage detection.
// Threat model: a merchant colludes with fake "customers" to invent udhaar and farm credit lines.
import { outstanding } from './store.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

export function detectFraud(state, now = Date.now()) {
  const flags = [];

  // R1: one device confirming entries for several different customers
  const byDevice = new Map();
  for (const e of state.entries) {
    if (!e.confirmDevice || e.status !== 'confirmed') continue;
    const set = byDevice.get(e.confirmDevice) || new Set();
    set.add(e.customerId);
    byDevice.set(e.confirmDevice, set);
  }
  for (const [device, set] of byDevice) {
    if (set.size >= 3) flags.push({ rule: 'R1_SHARED_DEVICE', severity: 'high', device, customers: [...set], text: `${set.size} different customers confirmed entries from the same phone (${device})` });
  }

  // R2: burst onboarding of many brand-new customers at one shop
  for (const m of state.merchants) {
    const firstSeen = new Map();
    for (const e of state.entries.filter((x) => x.merchantId === m.id)) {
      firstSeen.set(e.customerId, Math.min(firstSeen.get(e.customerId) ?? Infinity, e.createdAt));
    }
    const recentNew = [...firstSeen].filter(([, t]) => t > now - 30 * MIN).map(([c]) => c);
    if (recentNew.length >= 4) flags.push({ rule: 'R2_BURST_ONBOARDING', severity: 'high', merchantId: m.id, customers: recentNew, text: `${m.name}: ${recentNew.length} new udhaar customers created within 30 minutes` });

    // R3: suspiciously round, large amounts in the recent window
    const recent = state.entries.filter((x) => x.merchantId === m.id && x.createdAt > now - DAY);
    const round = recent.filter((x) => x.amount >= 1000 && x.amount % 500 === 0);
    if (recent.length >= 4 && round.length / recent.length >= 0.8) flags.push({ rule: 'R3_ROUND_AMOUNTS', severity: 'medium', merchantId: m.id, customers: [...new Set(round.map((x) => x.customerId))], text: `${m.name}: ${round.length}/${recent.length} entries today are large round amounts (₹1,000+ multiples of 500)` });
  }

  // R4: credit-line requests from customers with almost no history
  for (const req of state.creditLines.filter((l) => l.status === 'requested_blocked')) {
    flags.push({ rule: 'R4_INSTANT_CREDIT_SEEKING', severity: 'medium', customers: [req.customerId], text: `${req.customerId} asked for Postpaid within a day of their first udhaar entry` });
  }

  // R5: genuine customer over-borrowing across shops (protects merchants AND the borrower)
  for (const c of state.customers) {
    const owed = new Map();
    let overdue = 0;
    for (const e of state.entries.filter((x) => x.customerId === c.id && outstanding(x) > 0)) {
      owed.set(e.merchantId, (owed.get(e.merchantId) || 0) + outstanding(e));
      overdue = Math.max(overdue, (now - e.createdAt) / DAY);
    }
    if (owed.size >= 3 && overdue > 30) flags.push({ rule: 'R5_CROSS_SHOP_OVERBORROWING', severity: 'medium', customers: [c.id], text: `${c.name} owes ${owed.size} shops; oldest due ${Math.round(overdue)} days (aggregate signal only, no raw ledger shared)` });
  }

  return flags;
}

export function buildGraph(state, flags) {
  const flaggedCustomers = new Set(flags.filter((f) => f.severity === 'high').flatMap((f) => f.customers || []));
  const watchCustomers = new Set(flags.filter((f) => f.severity !== 'high').flatMap((f) => f.customers || []));
  const flaggedMerchants = new Set(flags.filter((f) => f.merchantId && f.severity === 'high').map((f) => f.merchantId));
  const nodes = [
    ...state.merchants.map((m) => ({ id: m.id, label: m.name, kind: 'merchant', risk: flaggedMerchants.has(m.id) ? 'high' : 'ok' })),
    ...state.customers.map((c) => ({ id: c.id, label: c.name, kind: 'customer', risk: flaggedCustomers.has(c.id) ? 'high' : watchCustomers.has(c.id) ? 'watch' : 'ok' })),
  ];
  const edgeMap = new Map();
  for (const e of state.entries) {
    const k = `${e.customerId}|${e.merchantId}`;
    const cur = edgeMap.get(k) || { source: e.customerId, target: e.merchantId, volume: 0, due: 0 };
    cur.volume += e.amount;
    cur.due += outstanding(e);
    edgeMap.set(k, cur);
  }
  const devices = new Map();
  for (const e of state.entries) if (e.confirmDevice) devices.set(e.confirmDevice, [...new Set([...(devices.get(e.confirmDevice) || []), e.customerId])]);
  const deviceEdges = [];
  for (const [device, custs] of devices) {
    if (custs.length > 1) for (let i = 1; i < custs.length; i++) deviceEdges.push({ source: custs[0], target: custs[i], device });
  }
  return { nodes, edges: [...edgeMap.values()], deviceEdges };
}
