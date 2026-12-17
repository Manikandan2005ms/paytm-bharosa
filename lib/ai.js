// AI layer. Uses Claude (Anthropic SDK) when credentials are available; otherwise falls
// back to a deterministic offline engine so the demo never breaks on stage Wi-Fi.
import Anthropic from '@anthropic-ai/sdk';
import { aliasScore, detectLanguage, extractAmount, extractItems, extractType, spokenName } from './text.js';

export const MODEL = process.env.BHAROSA_MODEL || 'claude-opus-5-5';
const OFFLINE = process.env.BHAROSA_OFFLINE === '1';
const hasCreds = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

const client = !OFFLINE && hasCreds ? new Anthropic({ timeout: 25_000, maxRetries: 1 }) : null;

export function aiStatus() {
  return { live: Boolean(client), model: client ? MODEL : 'offline-rules-engine' };
}

// One structured-output call to Claude. Returns parsed JSON or throws.
async function callJSON({ system, content, schema, maxTokens = 2000 }) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content }],
  });
  if (response.stop_reason === 'refusal') throw new Error(`refusal: ${response.stop_details?.category ?? 'unknown'}`);
  const text = response.content.find((b) => b.type === 'text');
  if (!text) throw new Error('no text block in response');
  return JSON.parse(text.text);
}

async function withFallback(label, liveFn, offlineFn, log) {
  const t0 = Date.now();
  if (client) {
    try {
      const out = await liveFn();
      log?.({ task: label, engine: MODEL, ms: Date.now() - t0, ok: true });
      return { ...out, _engine: MODEL };
    } catch (err) {
      log?.({ task: label, engine: MODEL, ms: Date.now() - t0, ok: false, error: String(err.message || err).slice(0, 160) });
    }
  }
  const out = offlineFn();
  log?.({ task: label, engine: 'offline', ms: Date.now() - t0, ok: true });
  return { ...out, _engine: 'offline' };
}

// ---------- 1. Voice/text udhaar entry → structured entry ----------

const ENTRY_SCHEMA = {
  type: 'object',
  properties: {
    customer_id: { type: 'string', description: 'id from the customer list, or "NEW" if not in the list' },
    customer_name: { type: 'string' },
    amount: { type: 'integer', description: 'rupees' },
    type: { type: 'string', enum: ['credit', 'payment'], description: 'credit = goods given on udhaar; payment = customer paid back in cash' },
    items: { type: 'array', items: { type: 'string' } },
    language: { type: 'string', enum: ['hi', 'mr', 'en', 'ta', 'te', 'bn', 'gu', 'kn'] },
    confidence: { type: 'number' },
    soundbox_reply: { type: 'string', description: 'short spoken confirmation for the shopkeeper, in the language they spoke' },
    customer_message: { type: 'string', description: 'message to the customer in THEIR language asking them to confirm the entry' },
  },
  required: ['customer_id', 'customer_name', 'amount', 'type', 'items', 'language', 'confidence', 'soundbox_reply', 'customer_message'],
  additionalProperties: false,
};

const SYSTEM_ENTRY = `You are the ledger engine inside a Paytm AI Soundbox at an Indian kirana store.
The shopkeeper speaks short, code-mixed sentences (Hindi, Marathi, English, Hinglish; Latin or Devanagari script) to record udhaar (goods given on credit) or a cash repayment.
Extract one ledger entry. Match the customer against the provided list using names, nicknames and honorifics (tai, bhau, bhai, ji, didi); output "NEW" only if no reasonable match exists.
Amounts are in rupees; never invent an amount. Items are short English nouns (milk, atta, oil, sugar, rice, dal, soap, tea, biscuits, bread, eggs, medicine...).
soundbox_reply: at most 12 words, same language as the shopkeeper, confirming the amount and name.
customer_message: polite, at most 35 words, in the customer's preferred language, naming the shop, the amount and the items, and asking them to tap Confirm or Dispute.`;

export async function parseEntry({ text, merchant, customers, log }) {
  const list = customers.map((c) => ({ id: c.id, name: c.name, aliases: c.aliases, preferred_language: c.language }));
  return withFallback(
    'parse_entry',
    () =>
      callJSON({
        system: SYSTEM_ENTRY,
        schema: ENTRY_SCHEMA,
        content: `Shop: ${merchant.name} (${merchant.city})\nCustomers: ${JSON.stringify(list)}\nShopkeeper said: """${text}"""`,
      }),
    () => offlineParseEntry(text, merchant, customers),
    log,
  );
}

export function offlineParseEntry(text, merchant, customers) {
  const ranked = customers.map((c) => ({ c, s: aliasScore(text, c.aliases) })).sort((a, b) => b.s - a.s);
  const best = ranked[0];
  const matched = best && best.s >= 0.72 ? best.c : null;
  const amount = extractAmount(text);
  const items = extractItems(text);
  const type = extractType(text);
  const language = detectLanguage(text);
  const name = matched ? matched.name : 'New customer';
  return {
    customer_id: matched ? matched.id : 'NEW',
    customer_name: name,
    amount,
    type,
    items,
    language,
    confidence: matched && amount ? +(0.55 + best.s * 0.4).toFixed(2) : 0.3,
    soundbox_reply: soundboxReply(language, matched ? spokenName(matched) : name, amount, type),
    customer_message: confirmMessage(matched?.language || language, merchant.name, amount, items, type),
  };
}

export function soundboxReply(lang, name, amount, type) {
  const first = name.split(' ')[0];
  if (type === 'payment') {
    return { mr: `${first} यांचे ${amount} रुपये जमा झाले`, hi: `${first} के ${amount} रुपये जमा हो गए`, en: `${amount} rupees received from ${first}` }[lang] || `${amount} rupees received from ${first}`;
  }
  return { mr: `${first} यांच्या खात्यात ${amount} रुपये उधारी लिहिली`, hi: `${first} के खाते में ${amount} रुपये उधार लिख दिया`, en: `${amount} rupees added to ${first}'s khata` }[lang] || `${amount} rupees added to ${first}'s khata`;
}

export function confirmMessage(lang, shop, amount, items, type) {
  const it = items.length ? ` (${items.join(', ')})` : '';
  if (type === 'payment') {
    return { mr: `${shop}: तुमचे ₹${amount} जमा झाले. बरोबर आहे का?`, hi: `${shop}: आपके ₹${amount} जमा हुए. क्या यह सही है?`, en: `${shop}: ₹${amount} received from you. Is this correct?` }[lang];
  }
  return {
    mr: `${shop} ने तुमच्या खात्यात ₹${amount}${it} उधारी लिहिली आहे. कृपया ✅ पुष्टी करा किंवा ❌ आक्षेप घ्या.`,
    hi: `${shop} ने आपके खाते में ₹${amount}${it} उधार लिखा है. कृपया ✅ पुष्टि करें या ❌ आपत्ति दर्ज करें.`,
    en: `${shop} added ₹${amount}${it} to your khata. Please ✅ Confirm or ❌ Dispute.`,
  }[lang] || `${shop} added ₹${amount}${it} to your khata. Please ✅ Confirm or ❌ Dispute.`;
}

// ---------- 2. Handwritten bahi-khata page → rows ----------

const LEDGER_SCHEMA = {
  type: 'object',
  properties: {
    page_language: { type: 'string' },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          customer_name: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD if legible, else empty string' },
          amount: { type: 'integer' },
          type: { type: 'string', enum: ['credit', 'payment'] },
          note: { type: 'string' },
          confidence: { type: 'number' },
        },
        required: ['customer_name', 'date', 'amount', 'type', 'note', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['page_language', 'rows'],
  additionalProperties: false,
};

export async function readLedgerImage({ base64, mediaType, merchant, hintCustomer, log }) {
  return withFallback(
    'read_bahi_khata',
    () =>
      callJSON({
        maxTokens: 6000,
        system:
          'You digitise handwritten Indian shop ledgers (bahi-khata) written in Devanagari, Gujarati, Latin or mixed scripts. Read every legible row. "Jama"/जमा or a payment column means type=payment; otherwise udhaar is type=credit. Give a confidence per row and never guess illegible amounts (skip such rows).',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } },
          { type: 'text', text: `Shop: ${merchant.name}. ${hintCustomer ? `This page is the account of ${hintCustomer}.` : ''} Extract all rows.` },
        ],
        schema: LEDGER_SCHEMA,
      }),
    () => offlineLedgerSample(hintCustomer),
    log,
  );
}

// Demo fallback: the rows of the sample ledger page shipped in /public/sample-bahi-khata.svg
export function offlineLedgerSample(hintCustomer = 'Imran Shaikh') {
  const today = new Date();
  const d = (monthsAgo, day) => {
    const x = new Date(today.getFullYear(), today.getMonth() - monthsAgo, day);
    return x.toISOString().slice(0, 10);
  };
  const rows = [];
  const plan = [[9, 3, 240], [9, 11, 310], [8, 2, 180], [8, 19, 420], [7, 5, 260], [7, 22, 350], [6, 8, 200], [6, 25, 390], [5, 10, 280], [5, 27, 330], [4, 6, 450], [4, 21, 220], [3, 9, 300], [3, 26, 270]];
  for (const [m, day, amt] of plan) {
    rows.push({ customer_name: hintCustomer, date: d(m, day), amount: amt, type: 'credit', note: 'kirana saman', confidence: 0.93 });
    rows.push({ customer_name: hintCustomer, date: d(m, Math.min(day + 6, 28)), amount: amt, type: 'payment', note: 'jama', confidence: 0.9 });
  }
  return { page_language: 'hi', rows };
}

// ---------- 3. Reconciliation tie-break ----------

export async function reconcileTieBreak({ payment, candidates, log }) {
  const schema = {
    type: 'object',
    properties: { customer_id: { type: 'string' }, reason: { type: 'string' } },
    required: ['customer_id', 'reason'],
    additionalProperties: false,
  };
  return withFallback(
    'reconcile_tiebreak',
    () =>
      callJSON({
        maxTokens: 600,
        system: 'You match an incoming UPI payment at an Indian shop to the customer whose udhaar it repays. Consider payer name (may be a bank-registered full name or transliteration), UPI ID, the amount vs open dues, and recency. Answer with one customer_id from the candidates, or "NONE".',
        content: JSON.stringify({ payment, candidates }),
        schema,
      }),
    // Offline: only accept the top candidate when the name genuinely resembles the payer
    () => (candidates[0] && candidates[0].signals.nameSim >= 0.75
      ? { customer_id: candidates[0].customer_id, reason: 'payer name matches customer; amount fits dues' }
      : { customer_id: 'NONE', reason: 'payer name does not match any customer with open udhaar' }),
    log,
  );
}

// ---------- 4. Vernacular collections reminder ----------

export async function collectionsMessage({ customer, merchant, due, daysOverdue, log }) {
  const schema = {
    type: 'object',
    properties: { message: { type: 'string' }, offer_part_payment: { type: 'boolean' }, suggested_part_amount: { type: 'integer' } },
    required: ['message', 'offer_part_payment', 'suggested_part_amount'],
    additionalProperties: false,
  };
  return withFallback(
    'collections_message',
    () =>
      callJSON({
        maxTokens: 800,
        system:
          'Write a WhatsApp reminder on behalf of a neighbourhood shopkeeper about unpaid udhaar. Rules: warm, respectful, no threats, no shaming, no mention of legal action or family, under 45 words, in the customer\'s language, mention the amount and a Paytm UPI pay link placeholder [PAY_LINK]. If dues are older than 20 days, offer a part-payment option.',
        content: JSON.stringify({ customer: customer.name, language: customer.language, shop: merchant.name, due, daysOverdue }),
        schema,
      }),
    () => {
      const part = Math.round(due / 2 / 10) * 10;
      const msg = {
        mr: `नमस्कार ${customer.name.split(' ')[0]} ताई/भाऊ, ${merchant.name} कडून आठवण: तुमची ₹${due} उधारी बाकी आहे. सोयीनुसार [PAY_LINK] वर भरा.${daysOverdue > 20 ? ` आत्ता ₹${part} भरले तरी चालेल.` : ''} धन्यवाद 🙏`,
        hi: `नमस्ते ${customer.name.split(' ')[0]} जी, ${merchant.name} से याद दिला रहे हैं: आपका ₹${due} उधार बाकी है. सुविधा अनुसार [PAY_LINK] से भुगतान करें.${daysOverdue > 20 ? ` अभी ₹${part} भी दे सकते हैं.` : ''} धन्यवाद 🙏`,
      }[customer.language] || `Hello ${customer.name}, a gentle reminder from ${merchant.name}: ₹${due} is pending. Pay via [PAY_LINK] when convenient. Thank you 🙏`;
      return { message: msg, offer_part_payment: daysOverdue > 20, suggested_part_amount: daysOverdue > 20 ? part : 0 };
    },
    log,
  );
}
