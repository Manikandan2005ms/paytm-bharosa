// Credit decisions: Postpaid eligibility (lender policy + Bharosa Score) and merchant loans.
// Paytm acts as Lending Service Provider; the lender (e.g. Suryoday SFB) owns the policy.
import { APPROVAL_THRESHOLD } from './score.js';
import { outstanding } from './store.js';

export const LENDER = 'Suryoday Small Finance Bank (demo)';

export const POLICY = {
  minScore: APPROVAL_THRESHOLD,
  minTenureMonths: 3,
  minConfirmedEntries: 8,
  maxShopsOwing: 2,
  minLimit: 1000,
  maxLimit: 5000, // pilot cap per the 45-day plan
};

export function postpaidDecision(scored, features, fraudFlags, customerId) {
  const reasons = [];
  if (!features) return { eligible: false, reasons: ['No consented ledger history yet'] };
  const meta = features._meta;
  if (features.tenure_months < POLICY.minTenureMonths) reasons.push(`Needs ${POLICY.minTenureMonths}+ months of history (has ${features.tenure_months})`);
  if (meta.confirmedEntries < POLICY.minConfirmedEntries) reasons.push(`Needs ${POLICY.minConfirmedEntries}+ confirmed entries (has ${meta.confirmedEntries})`);
  if (features.shops_owing > POLICY.maxShopsOwing) reasons.push(`Owes ${features.shops_owing} shops (max ${POLICY.maxShopsOwing})`);
  if (scored.score < POLICY.minScore) reasons.push(`Bharosa Score ${scored.score} below ${POLICY.minScore}`);
  if (fraudFlags.some((f) => (f.customers || []).includes(customerId) && f.severity === 'high')) reasons.push('Fraud-risk flag under review');
  const eligible = reasons.length === 0;
  const raw = meta.monthlySpend * 1.5 * (0.6 + (scored.score - POLICY.minScore) / 300);
  const limit = eligible ? Math.min(POLICY.maxLimit, Math.max(POLICY.minLimit, Math.round(raw / 500) * 500)) : 0;
  return { eligible, limit, reasons };
}

export function keyFactStatement(customer, limit) {
  return {
    lender: LENDER,
    lsp: 'Paytm (One97 Communications) – Lending Service Provider',
    product: 'Paytm Postpaid – credit line on UPI (pilot)',
    sanctionedLimit: limit,
    interestFreePeriod: 'Up to 30 days (bill date to due date)',
    annualPercentageRate: '0% if repaid by due date (illustrative)',
    lateFee: '₹50–₹150 by outstanding slab (illustrative; per lender schedule)',
    coolingOffPeriod: '3 days – exit without penalty',
    recovery: 'Lender fair-practice code; no third-party agent calls before 30 days past due',
    bureauReporting: 'Reported by the lender to credit bureaus (customer\'s first credit record)',
    grievanceOfficer: 'Nodal Grievance Officer, lender + Paytm (contact in app)',
    dataUse: 'Ledger data used for credit evaluation only with your consent; revocable anytime',
    customer: customer.name,
  };
}

// Receivables-based working capital: UPI inflow + quality of the udhaar book
export function merchantLoanOffer(state, merchantId, scoreFn) {
  const m = state.merchants.find((x) => x.id === merchantId);
  const book = state.entries.filter((e) => e.merchantId === merchantId && e.type === 'credit');
  const open = book.filter((e) => outstanding(e) > 0);
  const receivables = open.reduce((s, e) => s + outstanding(e), 0);
  const customers = [...new Set(open.map((e) => e.customerId))];
  const weighted = customers.map((cid) => {
    const due = open.filter((e) => e.customerId === cid).reduce((s, e) => s + outstanding(e), 0);
    return { cid, due, score: scoreFn(cid) ?? 600 };
  });
  const qualityIdx = receivables ? weighted.reduce((s, w) => s + w.due * Math.min(1, Math.max(0, (w.score - 500) / 350)), 0) / receivables : 0.5;
  const settled = book.filter((e) => e.settledAt);
  const digitalShare = settled.length ? settled.filter((e) => e.settlements.some((x) => x.via !== 'cash')).length / settled.length : 0;
  const offer = Math.round(Math.min(300000, m.monthlyUpiInflow * 1.2 * (0.5 + 0.5 * qualityIdx)) / 5000) * 5000;
  return {
    merchantId,
    merchant: m.name,
    monthlyUpiInflow: m.monthlyUpiInflow,
    udhaarReceivables: receivables,
    receivablesQuality: +qualityIdx.toFixed(2),
    digitalRepaymentShare: +digitalShare.toFixed(2),
    offerAmount: offer,
    tenureMonths: 9,
    lender: 'Partner NBFC (demo)',
    rationale: `Sized on ₹${m.monthlyUpiInflow.toLocaleString('en-IN')} monthly UPI inflow, adjusted by udhaar-book quality ${Math.round(qualityIdx * 100)}%`,
  };
}
