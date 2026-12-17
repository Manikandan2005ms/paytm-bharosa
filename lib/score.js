// Bharosa Score: an explainable repayment-propensity model.
//
// HONESTY NOTE: there is no public kirana-udhaar dataset, so the prototype trains a
// logistic regression on a SYNTHETIC population produced by a behavioural simulator
// (latent reliability, income shocks, multi-shop borrowing). In the pilot the same
// pipeline is retrained on real, consented Business Khata + Postpaid outcomes.

export const FEATURES = [
  { key: 'tenure_months', praise: { en: 'long relationship with the shop', hi: 'दुकान से पुराना रिश्ता', mr: 'दुकानाशी जुने नाते' }, better: 1, label: { en: 'months of history with the shop', hi: 'दुकान के साथ महीनों का रिकॉर्ड', mr: 'दुकानासोबत महिन्यांचा इतिहास' } },
  { key: 'entries_90d', praise: { en: 'regular khata purchases', hi: 'नियमित खरीदारी', mr: 'नियमित खरेदी' }, better: 1, label: { en: 'regular purchases on khata', hi: 'खाते पर नियमित खरीदारी', mr: 'खात्यावर नियमित खरेदी' } },
  { key: 'avg_repay_days', praise: { en: 'repays quickly', hi: 'जल्दी भुगतान', mr: 'लवकर परतफेड' }, better: -1, label: { en: 'average days to repay', hi: 'चुकाने में औसत दिन', mr: 'परतफेडीचे सरासरी दिवस' } },
  { key: 'on_time_rate', praise: { en: 'pays on time', hi: 'समय पर भुगतान', mr: 'वेळेवर परतफेड' }, better: 1, label: { en: 'share repaid within 15 days', hi: '15 दिन में चुकाया गया हिस्सा', mr: '15 दिवसांत परतफेड' } },
  { key: 'max_overdue_days', praise: { en: 'never long overdue', hi: 'कभी ज़्यादा देरी नहीं', mr: 'कधीही जास्त उशीर नाही' }, better: -1, label: { en: 'longest overdue', hi: 'सबसे लंबी देरी', mr: 'सर्वात जास्त थकबाकी दिवस' } },
  { key: 'confirm_rate', praise: { en: 'confirms every entry', hi: 'हर एंट्री की पुष्टि', mr: 'प्रत्येक नोंदीची पुष्टी' }, better: 1, label: { en: 'entries confirmed by customer', hi: 'ग्राहक द्वारा पुष्टि की गई एंट्री', mr: 'ग्राहकाने पुष्टी केलेल्या नोंदी' } },
  { key: 'dispute_rate', praise: { en: 'no disputes', hi: 'कोई विवाद नहीं', mr: 'कोणताही वाद नाही' }, better: -1, label: { en: 'disputed entries', hi: 'विवादित एंट्री', mr: 'वादग्रस्त नोंदी' } },
  { key: 'outstanding_ratio', praise: { en: 'low dues vs spend', hi: 'कम बकाया', mr: 'कमी थकबाकी' }, better: -1, label: { en: 'current dues vs monthly spend', hi: 'बकाया बनाम मासिक खर्च', mr: 'थकबाकी विरुद्ध मासिक खर्च' } },
  { key: 'upi_repay_share', praise: { en: 'repays digitally via UPI', hi: 'UPI से भुगतान', mr: 'UPI ने परतफेड' }, better: 1, label: { en: 'repayments made via UPI', hi: 'UPI से चुकाया गया', mr: 'UPI ने परतफेड' } },
  { key: 'shops_owing', praise: { en: 'not over-borrowed', hi: 'ज़्यादा दुकानों का उधार नहीं', mr: 'जास्त दुकानांची उधारी नाही' }, better: -1, label: { en: 'number of shops owed', hi: 'कितनी दुकानों का बकाया', mr: 'किती दुकानांची थकबाकी' } },
];

// Deterministic PRNG so the model (and the demo) is reproducible
function mulberry32(seed) {
  return function rand() {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clip = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sigmoid = (z) => 1 / (1 + Math.exp(-z));

function gaussian(rand) {
  const u = Math.max(rand(), 1e-9);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function betaLike(rand, a, b) {
  // mean a/(a+b) approximation via averaged uniforms, good enough for a simulator
  let s = 0;
  for (let i = 0; i < 6; i++) s += rand();
  const mean = a / (a + b);
  return clip(mean + (s / 6 - 0.5) * 0.9, 0.02, 0.99);
}

export function simulatePopulation(n = 6000, seed = 42) {
  const rand = mulberry32(seed);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const r = betaLike(rand, 5, 2); // latent reliability
    const shock = rand() < 0.12 ? 1 : 0; // income shock (job loss, illness, crop failure)
    const gender = rand() < 0.5 ? 'F' : 'M';
    const language = ['mr', 'hi', 'ta', 'bn'][Math.floor(rand() * 4)];
    const avgRepay = clip(3 + 28 * (1 - r) + 6 * shock + gaussian(rand) * 4, 1, 75);
    const x = {
      tenure_months: clip(Math.round(1 + rand() * 35), 1, 36),
      entries_90d: clip(Math.round(4 + rand() * 50 + r * 10), 1, 70),
      avg_repay_days: avgRepay,
      on_time_rate: clip(r - 0.25 * shock + gaussian(rand) * 0.1, 0, 1),
      max_overdue_days: clip(avgRepay * (1.3 + rand()) + (1 - r) * 35 + shock * 20, 0, 150),
      confirm_rate: clip(0.72 + 0.22 * r + gaussian(rand) * 0.07, 0, 1),
      dispute_rate: clip((1 - r) * 0.14 + gaussian(rand) * 0.03, 0, 0.5),
      outstanding_ratio: clip((1 - r) * 1.9 + shock * 0.8 + gaussian(rand) * 0.3, 0, 4),
      upi_repay_share: clip(0.25 + 0.45 * r + gaussian(rand) * 0.15, 0, 1),
      shops_owing: clip(1 + Math.round(-Math.log(Math.max(rand(), 1e-6)) * (1 - r) * 1.6 + shock), 1, 6),
    };
    const z = -3.4 + 6.2 * (1 - r) + 1.4 * shock + 0.35 * (x.shops_owing - 1) - 0.015 * x.tenure_months;
    const y = rand() < sigmoid(z) ? 1 : 0; // 1 = defaulted (>30 days late) on next cycle
    rows.push({ x, y, gender, language });
  }
  return rows;
}

function toVector(x) {
  return FEATURES.map((f) => Number(x[f.key]) || 0);
}

export function auc(scores, labels) {
  const pairs = scores.map((s, i) => [s, labels[i]]).sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  let pos = 0;
  pairs.forEach(([, y], i) => {
    if (y === 1) {
      rankSum += i + 1;
      pos++;
    }
  });
  const neg = pairs.length - pos;
  if (!pos || !neg) return 0.5;
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

export function trainModel({ n = 6000, seed = 42, iters = 600, lr = 0.3, l2 = 0.001 } = {}) {
  const rows = simulatePopulation(n, seed);
  const split = Math.floor(rows.length * 0.8);
  const train = rows.slice(0, split);
  const test = rows.slice(split);
  const d = FEATURES.length;

  const X = train.map((r) => toVector(r.x));
  const mean = Array(d).fill(0);
  const std = Array(d).fill(0);
  X.forEach((v) => v.forEach((val, j) => (mean[j] += val / X.length)));
  X.forEach((v) => v.forEach((val, j) => (std[j] += (val - mean[j]) ** 2 / X.length)));
  for (let j = 0; j < d; j++) std[j] = Math.sqrt(std[j]) || 1;
  const Z = X.map((v) => v.map((val, j) => (val - mean[j]) / std[j]));
  const Y = train.map((r) => r.y);

  const w = Array(d).fill(0);
  let b = 0;
  for (let it = 0; it < iters; it++) {
    const gw = Array(d).fill(0);
    let gb = 0;
    for (let i = 0; i < Z.length; i++) {
      const p = sigmoid(b + Z[i].reduce((s, z, j) => s + z * w[j], 0));
      const err = p - Y[i];
      for (let j = 0; j < d; j++) gw[j] += (err * Z[i][j]) / Z.length;
      gb += err / Z.length;
    }
    for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] + l2 * w[j]);
    b -= lr * gb;
  }

  const model = { w, b, mean, std };
  const testPd = test.map((r) => predictPd(model, r.x));
  const testY = test.map((r) => r.y);
  const threshold = APPROVAL_THRESHOLD;
  const approvalBy = (key) => {
    const groups = {};
    test.forEach((r, i) => {
      const g = r[key];
      groups[g] ||= { n: 0, approved: 0, defaultsApproved: 0 };
      groups[g].n++;
      if (pdToScore(testPd[i]) >= threshold) {
        groups[g].approved++;
        groups[g].defaultsApproved += r.y;
      }
    });
    return Object.fromEntries(
      Object.entries(groups).map(([g, v]) => [g, { approvalRate: v.approved / v.n, badRateApproved: v.approved ? v.defaultsApproved / v.approved : 0 }]),
    );
  };
  model.metrics = {
    trainSize: train.length,
    testSize: test.length,
    baseDefaultRate: rows.reduce((s, r) => s + r.y, 0) / rows.length,
    auc: auc(testPd, testY),
    fairness: { gender: approvalBy('gender'), language: approvalBy('language') },
    threshold,
    note: 'Synthetic simulator data. Retrain on consented pilot data before any lending decision.',
  };
  return model;
}

export function predictPd(model, x) {
  const v = toVector(x);
  const z = model.b + v.reduce((s, val, j) => s + ((val - model.mean[j]) / model.std[j]) * model.w[j], 0);
  return sigmoid(z);
}

export const APPROVAL_THRESHOLD = 720;

export function pdToScore(pd) {
  return Math.round(300 + 600 * (1 - pd));
}

export function band(score) {
  if (score >= 760) return 'Excellent';
  if (score >= 680) return 'Good';
  if (score >= 600) return 'Fair';
  return 'Building';
}

// Explain a prediction: per-feature contribution to log-odds of default.
// Negative contribution = lowers risk (a strength); positive = raises risk.
export function explain(model, x, lang = 'en') {
  const contribs = FEATURES.map((f, j) => {
    const zval = (Number(x[f.key]) - model.mean[j]) / model.std[j];
    // goodSide: is the customer's value better than the population average, in the domain direction?
    return { key: f.key, label: f.label[lang] || f.label.en, praise: f.praise[lang] || f.praise.en, value: x[f.key], contribution: zval * model.w[j], goodSide: zval * f.better > 0 };
  });
  // Only surface reasons that agree with domain sense (guards against collinear-feature artefacts)
  const strengths = contribs.filter((c) => c.contribution < 0 && c.goodSide).sort((a, b) => a.contribution - b.contribution).slice(0, 3);
  const risks = contribs.filter((c) => c.contribution > 0 && !c.goodSide).sort((a, b) => b.contribution - a.contribution).slice(0, 2);
  return { strengths, risks, all: contribs };
}

export function scoreCustomer(model, x, lang = 'en') {
  const pd = predictPd(model, x);
  const score = pdToScore(pd);
  return { pd, score, band: band(score), features: x, explanation: explain(model, x, lang) };
}
