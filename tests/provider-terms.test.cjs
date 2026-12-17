'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { syncProviderBills, providerKey, advanceTerms, knownProviders } = require('../outsourcing-engine.js');

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const totals = doc => {
  const total = round2((doc.items || []).reduce((s, i) => s + Number(i.qty || 0) * Number(i.rate || 0), 0));
  const paid = (doc.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  return { total, paid };
};
const sync = state => syncProviderBills(state, { today: '2026-12-17', totalsFn: totals });
const GUDHAL = 'Sanya / Gudhal Design Studio';
const KEY = providerKey(GUDHAL);
const invoice = (over = {}) => ({
  id: 'inv1', type: 'Invoice', number: 'ED-0100', status: 'Sent', currency: 'INR', client: { name: 'Mistic Dubai' },
  items: [
    { name: 'Logo', qty: 1, rate: 24000, outsourced: { provider: GUDHAL, cost: 23000 } },
    { name: 'Identity', qty: 1, rate: 42000, outsourced: { provider: GUDHAL, cost: 30000 } },
    { name: 'Web', qty: 1, rate: 42000, outsourced: { provider: 'Eric Rodgers', cost: 0 } },
    { name: 'SEO', qty: 1, rate: 25000 },
    { name: 'Product', qty: 1, rate: 66000, outsourced: { provider: GUDHAL, cost: 60000 } }
  ],
  payments: [], ...over
});
const state = (doc, extra = {}) => ({ documents: [doc], vendorBills: [], providerTerms: [{ key: KEY, advancePercent: 30 }], ...extra });
const gudhalOpen = s => s.vendorBills.filter(b => b.providerKey === KEY && b.status !== 'Paid');
const gudhalTotal = s => round2(s.vendorBills.filter(b => b.providerKey === KEY).reduce((t, b) => t + b.amount, 0));

test('advanceTerms reads valid percents only', () => {
  const s = { providerTerms: [{ key: 'a', advancePercent: 30 }, { key: 'b', advancePercent: 0 }, { key: 'c', advancePercent: 120 }, { key: 'd' }] };
  assert.deepEqual([...advanceTerms(s)], [['a', 30]]);
});

test('no client payment: no bill, even with terms', () => {
  const s = state(invoice());
  sync(s);
  assert.equal(s.vendorBills.length, 0);
});

test('client advance arrives: Gudhal owed 30% of cost, not the client paid share', () => {
  const s = state(invoice({ payments: [{ amount: 99500, date: '2026-12-15' }] }));
  sync(s);
  assert.deepEqual(gudhalOpen(s).map(b => b.amount), [33900]);
  assert.equal(gudhalOpen(s)[0].due, '2026-12-22');
});

test('delivered but client not paid in full: still only the 30% advance', () => {
  const doc = invoice({ payments: [{ amount: 99500, date: '2026-12-15' }] });
  doc.items.forEach(i => { if (i.outsourced) i.outsourced.delivered = true; });
  const s = state(doc);
  sync(s);
  assert.equal(gudhalTotal(s), 33900);
});

test('client paid in full but not delivered: still only the 30% advance', () => {
  const s = state(invoice({ payments: [{ amount: 199000, date: '2026-12-30' }] }));
  sync(s);
  assert.equal(gudhalTotal(s), 33900);
});

test('delivered and paid in full: the 70% balance after the paid advance', () => {
  const doc = invoice({ payments: [{ amount: 99500, date: '2026-12-15' }] });
  const s = state(doc);
  sync(s);
  gudhalOpen(s)[0].status = 'Paid';
  doc.payments.push({ amount: 99500, date: '2027-01-20' });
  doc.items.forEach(i => { if (i.outsourced) i.outsourced.delivered = true; });
  sync(s);
  assert.deepEqual(gudhalOpen(s).map(b => b.amount), [79100]);
  assert.equal(gudhalTotal(s), 113000);
});

test('balance only for the lines ticked delivered', () => {
  const doc = invoice({ payments: [{ amount: 199000, date: '2027-01-20' }] });
  doc.items[0].outsourced.delivered = true; // Logo 23000
  const s = state(doc);
  sync(s);
  assert.equal(gudhalTotal(s), round2(33900 + 23000 * 0.7));
});

test('providers without terms still follow client payments', () => {
  const doc = invoice({ payments: [{ amount: 99500, date: '2026-12-15' }] });
  const s = state(doc, { providerTerms: [] });
  sync(s);
  assert.equal(gudhalTotal(s), 56500);
});

test('knownProviders lists providers from documents and bills with their terms', () => {
  const s = state(invoice());
  s.vendorBills.push({ id: 'x', vendor: 'Pixel', category: 'Outsourced services', providerKey: 'pixel', amount: 1, status: 'Paid' });
  assert.deepEqual(knownProviders(s).map(p => [p.key, p.name, p.advancePercent]), [
    ['eric-rodgers', 'Eric Rodgers', null], ['pixel', 'Pixel', null], [KEY, GUDHAL, 30]
  ]);
});
