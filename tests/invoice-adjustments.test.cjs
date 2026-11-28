'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { withAdjustments, adjustedTotal } = require('../invoice-adjustments.js');

const base = doc => {
  const total = doc.total, paid = (doc.payments || []).reduce((s, p) => s + p.amount, 0);
  return { total, paid, balance: total - paid };
};
const totals = withAdjustments(base);

test('TDS settles the balance without changing cash paid', () => {
  const doc = { type: 'Invoice', total: 12000, payments: [{ amount: 10800 }], adjustments: [{ type: 'TDS', amount: 1200 }] };
  assert.deepEqual(totals(doc), { total: 12000, paid: 10800, adjusted: 1200, balance: 0 });
});

test('invoices without adjustments are unchanged', () => {
  const doc = { type: 'Invoice', total: 5000, payments: [{ amount: 1000 }] };
  assert.deepEqual(totals(doc), { total: 5000, paid: 1000, balance: 4000 });
});

test('only invoices are adjusted', () => {
  const doc = { type: 'Proforma', total: 5000, payments: [], adjustments: [{ amount: 500 }] };
  assert.equal(totals(doc).balance, 5000);
});

test('bad amounts are ignored and totals are rounded', () => {
  assert.equal(adjustedTotal({ adjustments: [{ amount: 100.105 }, { amount: -5 }, { amount: 'x' }, null] }), 100.11);
});

test('wrapping twice is harmless', () => {
  assert.equal(withAdjustments(totals).__adjustments, true);
});
