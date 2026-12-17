import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offlineParseEntry } from '../lib/ai.js';
import { detectFraud } from '../lib/fraud.js';
import { applyPayment, rankCandidates } from '../lib/reconcile.js';
import { scoreCustomer, trainModel } from '../lib/score.js';
import { createState, customerDues, customerFeatures } from '../lib/store.js';
import { spokenName } from '../lib/text.js';

const state0 = () => createState();
const merchant = { id: 'm1', name: 'Sharma Kirana Stores', city: 'Nashik' };

test('parses code-mixed Marathi (Latin script)', () => {
  const s = state0();
  const p = offlineParseEntry('Sunita tai che 320 rupaye udhaar, doodh ani atta', merchant, s.customers);
  assert.equal(p.customer_id, 'c1');
  assert.equal(p.amount, 320);
  assert.equal(p.type, 'credit');
  assert.deepEqual(p.items, ['milk', 'atta']);
  assert.equal(p.language, 'mr');
});

test('parses Hindi in Devanagari and detects cash repayment', () => {
  const s = state0();
  const a = offlineParseEntry('रमेश भाऊ का ४५० उधार लिख दो, तेल और साबुन', merchant, s.customers);
  assert.equal(a.customer_id, 'c2');
  assert.equal(a.amount, 450);
  assert.deepEqual(a.items, ['oil', 'soap']);
  const b = offlineParseEntry('Kavita tai ne 500 jama kiye', merchant, s.customers);
  assert.equal(b.type, 'payment');
  assert.equal(b.customer_id, 'c4');
});

test('unknown name becomes NEW, never a wrong match', () => {
  const s = state0();
  const p = offlineParseEntry('Mohan ka 200 likh do', merchant, s.customers);
  assert.equal(p.customer_id, 'NEW');
});

test('UPI from bank-registered full name matches; stranger does not', () => {
  const s = state0();
  const r1 = rankCandidates(s, { merchantId: 'm1', payerName: 'SUNITA SANJAY PATIL', vpa: '', amount: 200 });
  assert.equal(r1[0].customer_id, 'c1');
  assert.ok(r1[0].signals.nameSim >= 0.99);
  const r2 = rankCandidates(s, { merchantId: 'm1', payerName: 'Rahul Verma', vpa: 'rahulv@ybl', amount: 150 });
  assert.ok(r2.every((r) => r.signals.nameSim < 0.75));
  const r3 = rankCandidates(s, { merchantId: 'm1', payerName: 'x', vpa: 'rameshj@ptyes', amount: 100 });
  assert.equal(r3[0].customer_id, 'c2');
});

test('payments close the oldest dues first', () => {
  const s = state0();
  const before = customerDues(s, 'c1', 'm1');
  const r = applyPayment(s, { customerId: 'c1', merchantId: 'm1', amount: 100, via: 'upi' });
  assert.equal(r.applied, Math.min(100, before));
  assert.equal(customerDues(s, 'c1', 'm1'), before - r.applied);
});

test('score separates reliable and risky customers; model AUC sane', () => {
  const model = trainModel();
  assert.ok(model.metrics.auc > 0.65);
  const s = state0();
  const score = (id) => {
    const { _meta, ...x } = customerFeatures(s, id);
    return scoreCustomer(model, x).score;
  };
  assert.ok(score('c1') > score('c4'));
  assert.ok(score('c4') > score('c5'));
});

test('fraud ring triggers shared-device and burst rules', () => {
  const s = state0();
  const now = Date.now();
  for (let i = 0; i < 5; i++) {
    const id = `fake${i}`;
    s.customers.push({ id, name: id, aliases: [id] });
    s.entries.push({ id: `fe${i}`, merchantId: 'm4', customerId: id, amount: 2000, type: 'credit', createdAt: now - i * 60000, status: 'confirmed', confirmDevice: 'dev-shared', paidAmount: 0, settlements: [] });
  }
  const rules = detectFraud(s).map((f) => f.rule);
  assert.ok(rules.includes('R1_SHARED_DEVICE'));
  assert.ok(rules.includes('R2_BURST_ONBOARDING'));
  assert.ok(rules.includes('R3_ROUND_AMOUNTS'));
});

test('soundbox speaks names in Devanagari', () => {
  const s = state0();
  assert.equal(spokenName(s.customers[0]), 'सुनीता');
});
