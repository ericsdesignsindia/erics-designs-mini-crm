'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const s = require('../subscriptions-engine.js');

const base = extra => ({ id: 's1', name: 'Canva Pro', vendor: 'Canva', category: 'Software & subscriptions', amount: 499, currency: 'INR', frequency: 'Monthly', startDate: '2026-12-10', payments: null, status: 'active', generated: {}, ...extra });

test('monthly, quarterly and annual payment dates', () => {
  assert.equal(s.period(base(), 1).date, '2027-01-10');
  assert.equal(s.period(base({ frequency: 'Quarterly' }), 1).date, '2027-03-10');
  assert.equal(s.period(base({ frequency: 'Annual' }), 1).date, '2027-12-10');
  assert.equal(s.period(base({ startDate: '2027-01-31' }), 1).date, '2027-02-28');
});

test('a bill is due 3 days before the payment date, once', () => {
  assert.deepEqual(s.duePeriods(base(), '2026-12-06', new Set()), []);
  assert.deepEqual(s.duePeriods(base(), '2026-12-07', new Set()).map(p => p.key), ['2026-12']);
  assert.deepEqual(s.duePeriods(base({ generated: { '2026-12': 'b' } }), '2026-12-07', new Set()), []);
  assert.deepEqual(s.duePeriods(base(), '2026-12-07', new Set(['sub-s1-2026-12'])), [], 'a bill made on another device counts');
});

test('missed months are caught up; a fixed number of payments stops; paused and stopped bill nothing', () => {
  assert.deepEqual(s.duePeriods(base({ startDate: '2026-10-10' }), '2026-12-03', new Set()).map(p => p.key), ['2026-10', '2026-11']);
  assert.deepEqual(s.duePeriods(base({ startDate: '2026-08-10', payments: 2 }), '2026-12-03', new Set()).map(p => p.key), ['2026-08', '2026-09']);
  assert.deepEqual(s.duePeriods(base({ startDate: '2026-10-10', status: 'paused' }), '2026-12-03', new Set()), []);
  assert.deepEqual(s.duePeriods(base({ startDate: '2026-10-10', stoppedOn: '2026-10-20' }), '2026-12-03', new Set()).map(p => p.key), ['2026-10']);
});

test('older recurring costs without a start date use their next payment date and count as active', () => {
  const old = { id: 'o1', name: 'Hosting', vendor: 'GoDaddy', amount: 300, currency: 'INR', frequency: 'Monthly', nextDate: '2026-12-05' };
  assert.equal(s.validate(old), null);
  assert.deepEqual(s.duePeriods(old, '2026-12-03', new Set()).map(p => p.key), ['2026-12']);
});

test('builds a Pending vendor bill that Mark paid can record as an expense', () => {
  const bill = s.buildBill(base({ note: 'Team plan' }), s.period(base(), 0), 'now');
  assert.deepEqual(bill, {
    id: 'sub-s1-2026-12', vendor: 'Canva', category: 'Software & subscriptions', amount: 499, currency: 'INR', due: '2026-12-10',
    status: 'Pending', note: 'Canva Pro · December 2026 · Team plan', autoSubscription: true, subscriptionId: 's1', subscriptionPeriod: '2026-12', created: 'now'
  });
});

test('monthly cost compares frequencies; progress shows next payment', () => {
  assert.equal(s.monthlyCost(base({ amount: 1200, frequency: 'Annual' })), 100);
  assert.equal(s.monthlyCost(base({ amount: 900, frequency: 'Quarterly' })), 300);
  const p = s.progress(base({ generated: { '2026-12': 'b' } }), '2026-12-03');
  assert.equal(p.billed, 1);
  assert.equal(p.next.date, '2027-01-10');
  assert.equal(s.progress(base({ payments: 3 }), '2026-12-03').lastDate, '2027-02-10');
});

test('validation', () => {
  assert.equal(s.validate(base()), null);
  assert.match(s.validate(base({ vendor: '' })), /vendor/);
  assert.match(s.validate(base({ amount: 0 })), /amount/);
  assert.match(s.validate(base({ payments: 0 })), /payments/);
});
