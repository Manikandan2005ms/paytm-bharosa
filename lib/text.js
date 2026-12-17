// Text helpers for code-mixed Indian-language input (Latin + Devanagari).
// Used by the offline parser and by reconciliation name matching.

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

export function normalizeDigits(s) {
  return String(s).replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
}

export function normalize(s) {
  return normalizeDigits(String(s || ''))
    .toLowerCase()
    .replace(/[₹,.!?।:;"'()\-_/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokens(s) {
  return normalize(s).split(' ').filter(Boolean);
}

// Levenshtein-based similarity in [0,1]
export function similarity(a, b) {
  a = normalize(a);
  b = normalize(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return 1 - dp[m][n] / Math.max(m, n);
}

// Name similarity robust to bank-registered full names ("SUNITA SANJAY PATIL" vs "Sunita Patil"):
// max of whole-string similarity and the share of alias tokens found (fuzzily) in the payer name.
export function nameSimilarity(payer, alias) {
  const pt = tokens(payer);
  const at = tokens(alias);
  if (!pt.length || !at.length) return 0;
  const hit = at.filter((a) => pt.some((p) => similarity(p, a) >= 0.8)).length / at.length;
  return Math.max(similarity(payer, alias), hit);
}

// Spoken form of a name for the Soundbox voice: prefer a Devanagari alias
export function spokenName(customer) {
  const dev = (customer.aliases || []).find((a) => /[\u0900-\u097F]/.test(a));
  return (dev || customer.name).split(' ')[0];
}

// Best similarity of any alias against any token window of the text
export function aliasScore(text, aliases) {
  const toks = tokens(text);
  let best = 0;
  for (const alias of aliases) {
    const aToks = tokens(alias);
    const w = aToks.length;
    for (let i = 0; i + w <= toks.length; i++) {
      const window = toks.slice(i, i + w).join(' ');
      best = Math.max(best, similarity(window, alias));
    }
  }
  return best;
}

export function detectLanguage(text) {
  const t = normalize(text);
  const marathi = ['che', 'chi', 'cha', 'ani', 'dile', 'sakhar', 'pith', 'tai', 'चे', 'ची', 'चा', 'आणि', 'दिले', 'साखर', 'पीठ', 'ताई', 'उधारी', 'लिहा'];
  const hindi = ['ka', 'ki', 'ke', 'aur', 'diye', 'likh', 'do', 'का', 'की', 'के', 'और', 'दिए', 'लिख', 'दो', 'चीनी'];
  const toks = new Set(t.split(' '));
  const mr = marathi.filter((w) => toks.has(w)).length;
  const hi = hindi.filter((w) => toks.has(w)).length;
  if (mr === 0 && hi === 0) return /[ऀ-ॿ]/.test(text) ? 'hi' : 'en';
  return mr >= hi ? 'mr' : 'hi';
}

export const ITEM_LEXICON = {
  milk: ['doodh', 'dudh', 'दूध', 'milk'],
  atta: ['atta', 'aata', 'आटा', 'पीठ', 'pith', 'flour'],
  oil: ['tel', 'तेल', 'oil'],
  sugar: ['sakhar', 'साखर', 'cheeni', 'chini', 'चीनी', 'sugar'],
  rice: ['chawal', 'चावल', 'tandul', 'तांदूळ', 'rice'],
  dal: ['dal', 'daal', 'दाल', 'डाळ'],
  soap: ['sabun', 'saban', 'साबुन', 'साबण', 'soap'],
  tea: ['chai', 'chaha', 'चाय', 'चहा', 'tea'],
  biscuits: ['biscuit', 'biskit', 'बिस्किट', 'बिस्कुट'],
  bread: ['bread', 'pav', 'ब्रेड', 'पाव'],
  eggs: ['egg', 'eggs', 'anda', 'ande', 'अंडे', 'अंडी'],
  medicine: ['dawai', 'dava', 'दवाई', 'औषध', 'medicine', 'tablet'],
};

export function extractItems(text) {
  const toks = tokens(text);
  const found = [];
  for (const [item, words] of Object.entries(ITEM_LEXICON)) {
    if (words.some((w) => toks.some((t) => similarity(t, w) >= 0.84))) found.push(item);
  }
  return found;
}

const PAYMENT_WORDS = ['jama', 'जमा', 'diye', 'दिए', 'dile', 'दिले', 'chukaya', 'चुकाया', 'paid', 'received', 'wapas', 'वापस', 'parat', 'परत'];

export function extractType(text) {
  const toks = tokens(text);
  return PAYMENT_WORDS.some((w) => toks.includes(normalize(w))) ? 'payment' : 'credit';
}

const HI_NUMBERS = { sau: 100, सौ: 100, hazaar: 1000, hazar: 1000, हज़ार: 1000, हजार: 1000, pachas: 50, पचास: 50, bees: 20, बीस: 20 };

export function extractAmount(text) {
  const t = normalize(text);
  const nums = t.match(/\d+(?:\.\d+)?/g);
  if (nums && nums.length) return Math.round(Math.max(...nums.map(Number)));
  // very small fallback for spoken number words: "do sau" → 200
  const toks = t.split(' ');
  let total = 0;
  for (let i = 0; i < toks.length; i++) {
    const v = HI_NUMBERS[toks[i]];
    if (v >= 100) {
      const prev = { ek: 1, do: 2, teen: 3, char: 4, panch: 5, एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5 }[toks[i - 1]] || 1;
      total += prev * v;
    } else if (v) total += v;
  }
  return total || 0;
}
