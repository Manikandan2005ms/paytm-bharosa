// In-memory store with deterministic seed data for the demo.
// All people, shops and UPI IDs below are fictional.

const DAY = 24 * 60 * 60 * 1000;

let seq = 1;
export const newId = (p) => `${p}_${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const MERCHANTS = [
  { id: 'm1', name: 'Sharma Kirana Stores', city: 'Nashik', language: 'mr', monthlyUpiInflow: 245000, soundbox: 'SB-AI-0711' },
  { id: 'm2', name: 'Ganesh Dairy', city: 'Nashik', language: 'mr', monthlyUpiInflow: 132000, soundbox: 'SB-AI-0932' },
  { id: 'm3', name: 'Om Medical', city: 'Nashik', language: 'hi', monthlyUpiInflow: 188000, soundbox: 'SB-AI-1044' },
  { id: 'm4', name: 'Lucky General Store', city: 'Nashik', language: 'hi', monthlyUpiInflow: 61000, soundbox: 'SB-AI-1203' },
];

export const CUSTOMERS = [
  { id: 'c1', name: 'Sunita Patil', aliases: ['sunita', 'sunita patil', 'sunita tai', 'सुनीता', 'सुनिता', 'सुनीता पाटील', 'सुनीता ताई'], language: 'mr', vpa: 'sunita.p@ptaxis', phone: '+91 98xxxx1201', device: 'dev-sunita', gender: 'F' },
  { id: 'c2', name: 'Ramesh Jadhav', aliases: ['ramesh', 'ramesh jadhav', 'ramesh bhau', 'रमेश', 'रमेश जाधव', 'रमेश भाऊ'], language: 'hi', vpa: 'rameshj@ptyes', phone: '+91 97xxxx3302', device: 'dev-ramesh', gender: 'M' },
  { id: 'c3', name: 'Imran Shaikh', aliases: ['imran', 'imran shaikh', 'imran bhai', 'इमरान', 'इमरान शेख', 'इमरान भाई'], language: 'hi', vpa: 'imran.s@pthdfc', phone: '+91 99xxxx4410', device: 'dev-imran', gender: 'M' },
  { id: 'c4', name: 'Kavita More', aliases: ['kavita', 'kavita more', 'kavita tai', 'कविता', 'कविता मोरे', 'कविता ताई'], language: 'mr', vpa: 'kavitamore@ptsbi', phone: '+91 90xxxx5521', device: 'dev-kavita', gender: 'F' },
  { id: 'c5', name: 'Raju Pawar', aliases: ['raju', 'raju pawar', 'राजू', 'राजू पवार'], language: 'hi', vpa: 'rajupawar@ptaxis', phone: '+91 93xxxx6630', device: 'dev-raju', gender: 'M' },
];

function mulberry32(seed) {
  return function rand() {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ITEMS = [['milk'], ['atta', 'oil'], ['rice', 'dal'], ['sugar', 'tea'], ['soap'], ['biscuits', 'bread'], ['eggs'], ['medicine']];

// profile: months of history, purchases/month, repay-days range, upi share, still-open overdue entries
const PROFILES = {
  c1: [{ m: 'm1', months: 14, perMonth: 7, repay: [3, 12], upi: 0.75 }, { m: 'm2', months: 10, perMonth: 8, repay: [2, 9], upi: 0.8 }],
  c2: [{ m: 'm1', months: 8, perMonth: 5, repay: [6, 22], upi: 0.5 }],
  c3: [{ m: 'm1', months: 1.6, perMonth: 4, repay: [2, 8], upi: 0.7 }],
  c4: [{ m: 'm1', months: 9, perMonth: 5, repay: [12, 38], upi: 0.3, openOverdue: 2 }, { m: 'm2', months: 6, perMonth: 4, repay: [15, 40], upi: 0.25, openOverdue: 1 }],
  c5: [{ m: 'm1', months: 7, perMonth: 4, repay: [20, 55], upi: 0.2, openOverdue: 2 }, { m: 'm3', months: 5, perMonth: 3, repay: [25, 60], upi: 0.1, openOverdue: 2 }, { m: 'm2', months: 4, perMonth: 3, repay: [18, 45], upi: 0.2, openOverdue: 1 }],
};

export function createState() {
  seq = 1;
  const rand = mulberry32(7);
  const now = Date.now();
  const state = {
    merchants: structuredClone(MERCHANTS),
    customers: structuredClone(CUSTOMERS),
    entries: [],
    payments: [],
    consents: [],
    creditLines: [],
    messages: [],
    announcements: [],
    fraudFlags: [],
    activity: [],
    merchantLoans: [],
    aiLog: [],
  };

  for (const [cid, profiles] of Object.entries(PROFILES)) {
    for (const p of profiles) {
      const n = Math.round(p.months * p.perMonth);
      const start = now - p.months * 30 * DAY;
      for (let i = 0; i < n; i++) {
        const createdAt = start + (i / n) * p.months * 30 * DAY + rand() * DAY;
        const amount = Math.round((80 + rand() * 520) / 10) * 10;
        const repayDays = p.repay[0] + rand() * (p.repay[1] - p.repay[0]);
        const isRecent = createdAt > now - 12 * DAY;
        const forcedOpen = p.openOverdue && i >= n - p.openOverdue - 3 && i < n - 3;
        const settledAt = createdAt + repayDays * DAY;
        const open = isRecent || forcedOpen || settledAt > now;
        const via = rand() < p.upi ? 'upi' : 'cash';
        state.entries.push({
          id: newId('e'),
          merchantId: p.m,
          customerId: cid,
          amount,
          type: 'credit',
          items: ITEMS[Math.floor(rand() * ITEMS.length)],
          createdAt: forcedOpen ? createdAt - 25 * DAY : createdAt,
          status: 'confirmed',
          confirmedAt: createdAt + 600000,
          confirmDevice: CUSTOMERS.find((c) => c.id === cid).device,
          paidAmount: open ? 0 : amount,
          settlements: open ? [] : [{ amount, via, at: settledAt }],
          settledAt: open ? null : settledAt,
          source: 'seed',
        });
      }
      state.consents.push({
        id: newId('cn'),
        customerId: cid,
        merchantId: p.m,
        purposes: ['ledger', 'credit_evaluation'],
        language: CUSTOMERS.find((c) => c.id === cid).language,
        channel: 'customer tap (in-app / WhatsApp)',
        at: start,
        revokedAt: null,
      });
    }
  }
  // A couple of disputed / unconfirmed historical entries for realism
  state.entries.filter((e) => e.customerId === 'c5').slice(0, 2).forEach((e) => (e.status = 'disputed'));
  return state;
}

export function customerById(state, id) {
  return state.customers.find((c) => c.id === id);
}

export function merchantById(state, id) {
  return state.merchants.find((m) => m.id === id);
}

export function outstanding(entry) {
  return entry.type === 'credit' && entry.status !== 'disputed' ? Math.max(0, entry.amount - entry.paidAmount) : 0;
}

export function customerDues(state, customerId, merchantId) {
  return state.entries
    .filter((e) => e.customerId === customerId && (!merchantId || e.merchantId === merchantId))
    .reduce((s, e) => s + outstanding(e), 0);
}

// Feature engineering for the Bharosa Score, computed live from the ledger.
// Only merchants where the customer has an active consent are used.
export function customerFeatures(state, customerId, now = Date.now()) {
  const consented = new Set(state.consents.filter((c) => c.customerId === customerId && !c.revokedAt && c.purposes.includes('credit_evaluation')).map((c) => c.merchantId));
  // Pending (not yet customer-confirmed) entries never feed the score
  const entries = state.entries.filter((e) => e.customerId === customerId && e.type === 'credit' && e.status !== 'pending' && consented.has(e.merchantId));
  if (!entries.length) return null;
  const first = Math.min(...entries.map((e) => e.createdAt));
  const settled = entries.filter((e) => e.settledAt);
  const repayDays = settled.map((e) => (e.settledAt - e.createdAt) / DAY);
  const openOverdue = entries.filter((e) => !e.settledAt && outstanding(e) > 0).map((e) => (now - e.createdAt) / DAY);
  const last90 = entries.filter((e) => e.createdAt > now - 90 * DAY);
  const monthlySpend = entries.reduce((s, e) => s + e.amount, 0) / Math.max(1, (now - first) / (30 * DAY));
  const due = entries.reduce((s, e) => s + outstanding(e), 0);
  const upiSettled = settled.filter((e) => e.settlements.some((x) => x.via === 'upi' || x.via === 'postpaid')).length;
  const shops = new Set(entries.filter((e) => outstanding(e) > 0).map((e) => e.merchantId));
  const confirmable = entries.filter((e) => e.source !== 'import');
  return {
    tenure_months: +((now - first) / (30 * DAY)).toFixed(1),
    entries_90d: last90.length,
    avg_repay_days: repayDays.length ? +(repayDays.reduce((a, b) => a + b, 0) / repayDays.length).toFixed(1) : 15,
    on_time_rate: repayDays.length ? +(repayDays.filter((d) => d <= 15).length / repayDays.length).toFixed(2) : 0.5,
    max_overdue_days: Math.round(Math.max(0, ...repayDays.filter((d) => d > 15), ...openOverdue.filter((d) => d > 15))),
    confirm_rate: confirmable.length ? +(confirmable.filter((e) => e.status === 'confirmed').length / confirmable.length).toFixed(2) : 1,
    dispute_rate: confirmable.length ? +(confirmable.filter((e) => e.status === 'disputed').length / confirmable.length).toFixed(2) : 0,
    outstanding_ratio: +(due / Math.max(1, monthlySpend)).toFixed(2),
    upi_repay_share: settled.length ? +(upiSettled / settled.length).toFixed(2) : 0,
    shops_owing: Math.max(1, shops.size),
    _meta: { confirmedEntries: entries.filter((e) => e.status === 'confirmed').length, monthlySpend: Math.round(monthlySpend), due, merchants: [...consented] },
  };
}
