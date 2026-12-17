// Auto-reconciliation: match an incoming UPI payment at a shop to the customer's open udhaar.
import { nameSimilarity } from './text.js';
import { outstanding } from './store.js';

export function rankCandidates(state, payment) {
  const open = state.entries.filter((e) => e.merchantId === payment.merchantId && outstanding(e) > 0);
  const byCustomer = new Map();
  for (const e of open) {
    const cur = byCustomer.get(e.customerId) || { customerId: e.customerId, due: 0, oldest: e.createdAt };
    cur.due += outstanding(e);
    cur.oldest = Math.min(cur.oldest, e.createdAt);
    byCustomer.set(e.customerId, cur);
  }
  const ranked = [];
  for (const cand of byCustomer.values()) {
    const c = state.customers.find((x) => x.id === cand.customerId);
    const vpaMatch = payment.vpa && c.vpa && payment.vpa.toLowerCase() === c.vpa.toLowerCase() ? 1 : 0;
    const nameSim = Math.max(...[c.name, ...c.aliases].map((a) => nameSimilarity(payment.payerName || '', a)));
    // amount fit: exact dues or a clean fraction of them is a strong signal
    const ratio = payment.amount / cand.due;
    const amountFit = ratio > 1.15 ? 0.3 : ratio >= 0.98 ? 1 : 0.6 + 0.4 * ratio;
    const score = vpaMatch ? 0.97 : 0.65 * nameSim + 0.35 * amountFit;
    ranked.push({ customer_id: c.id, name: c.name, vpa: c.vpa, due: cand.due, score: +score.toFixed(3), signals: { vpaMatch, nameSim: +nameSim.toFixed(2), amountFit: +amountFit.toFixed(2) } });
  }
  return ranked.sort((a, b) => b.score - a.score);
}

// Apply a payment to a customer's open entries at that shop, oldest first (FIFO).
export function applyPayment(state, { customerId, merchantId, amount, via, at = Date.now() }) {
  let left = amount;
  const touched = [];
  const open = state.entries
    .filter((e) => e.customerId === customerId && e.merchantId === merchantId && outstanding(e) > 0)
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const e of open) {
    if (left <= 0) break;
    const pay = Math.min(left, outstanding(e));
    e.paidAmount += pay;
    e.settlements.push({ amount: pay, via, at });
    if (outstanding(e) === 0) e.settledAt = at;
    left -= pay;
    touched.push({ entryId: e.id, applied: pay, closed: outstanding(e) === 0 });
  }
  return { applied: amount - left, advance: left, touched };
}
