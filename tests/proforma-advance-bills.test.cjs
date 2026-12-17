'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const outsourcing = require('../outsourcing-engine.js');
const referral = require('../referral-engine.js');

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
// Mirrors the CRM: a Proforma totals its proformaAmount lines; everything else qty x rate.
const totals = doc => {
  const subtotal = round2((doc.items || []).reduce((s, i) => s + (doc.type === 'Proforma' && i.proformaAmount != null ? Number(i.proformaAmount) : Number(i.qty || 0) * Number(i.rate || 0)), 0));
  const discount = round2(subtotal * Number(doc.discount || 0) / 100);
  const total = round2(subtotal - discount);
  const paid = (doc.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  return { subtotal, discount, tax: 0, total, paid };
};
const GUDHAL = 'Sanya / Gudhal Design Studio';
const KEY = outsourcing.providerKey(GUDHAL);
const items = () => [
  { name: 'Logo', qty: 1, rate: 24000, proformaAmount: 12000, outsourced: { provider: GUDHAL, cost: 23000 } },
  { name: 'Identity', qty: 1, rate: 42000, proformaAmount: 21000, outsourced: { provider: GUDHAL, cost: 30000 } },
  { name: 'Web', qty: 1, rate: 42000, proformaAmount: 21000, outsourced: { provider: 'Eric Rodgers', cost: 0 }, referralSkip: true },
  { name: 'SEO', qty: 1, rate: 25000, proformaAmount: 12500, referralSkip: true },
  { name: 'Product', qty: 1, rate: 66000, proformaAmount: 33000, outsourced: { provider: GUDHAL, cost: 60000 } }
];
const proforma = (over = {}) => ({
  id: 'pf1', type: 'Proforma', number: 'ED-PF-0007', status: 'Sent', currency: 'INR', client: { name: 'Mistic Dubai' },
  rootId: 'q20', items: items(), payments: [{ id: 'a1', amount: 99500, date: '2026-12-15' }],
  referral: { partnerId: 'p1', kind: 'vendor', type: 'cost', value: 10 }, ...over
});
const finalInvoice = (over = {}) => ({
  id: 'inv1', type: 'Invoice', number: 'ED-0100', status: 'Sent', currency: 'INR', client: { name: 'Mistic Dubai' },
  sourceId: 'pf1', sourceProformaId: 'pf1', rootId: 'q20', items: items(),
  payments: [{ id: 'a1', amount: 99500, date: '2026-12-15', sourceProformaId: 'pf1' }],
  referral: { partnerId: 'p1', kind: 'vendor', type: 'cost', value: 10 }, ...over
});
const state = (docs, extra = {}) => ({
  documents: docs, vendorBills: [], referralPartners: [{ id: 'p1', name: 'Sanya Sheikh' }],
  providerTerms: [{ key: KEY, advancePercent: 30 }], ...extra
});
const syncAll = s => {
  outsourcing.syncProviderBills(s, { today: '2026-12-17', totalsFn: totals });
  referral.syncCommissionBills(s, { today: '2026-12-17', totalsFn: totals });
};
const gudhal = s => s.vendorBills.filter(b => b.providerKey === KEY);
const commission = s => s.vendorBills.filter(b => b.category === 'Referral commission');

test('a proforma advance raises Gudhal\'s 30% and the commission share', () => {
  const s = state([proforma()]);
  syncAll(s);
  assert.deepEqual(gudhal(s).map(b => [b.amount, b.sourceInvoiceId, b.sourceInvoiceNumber]), [[33900, 'pf1', 'ED-PF-0007']]);
  // 10% of Gudhal's cost 113000 = 11300, half paid (99500 of the full 199000) = 5650.
  assert.deepEqual(commission(s).map(b => [b.amount, b.sourceInvoiceId]), [[5650, 'pf1']]);
});

test('a provider without terms is owed the share of the full deal paid, not of the proforma total', () => {
  const s = state([proforma()], { providerTerms: [] });
  syncAll(s);
  assert.deepEqual(gudhal(s).map(b => b.amount), [56500]);
});

test('no advance, a draft or a cancelled proforma raises nothing', () => {
  for (const over of [{ payments: [] }, { status: 'Draft' }, { status: 'Cancelled' }]) {
    const s = state([proforma(over)]);
    syncAll(s);
    assert.equal(s.vendorBills.length, 0, JSON.stringify(over));
  }
});

test('once the final invoice is sent, the proforma bills move to it and nothing is raised twice', () => {
  const s = state([proforma()]);
  syncAll(s);
  gudhal(s)[0].status = 'Paid';
  commission(s)[0].status = 'Paid';
  s.documents.push(finalInvoice());
  syncAll(s);
  assert.deepEqual(gudhal(s).map(b => [b.amount, b.status, b.sourceInvoiceId, b.sourceInvoiceNumber]), [[33900, 'Paid', 'inv1', 'ED-0100']]);
  assert.deepEqual(commission(s).map(b => [b.amount, b.status, b.sourceInvoiceId]), [[5650, 'Paid', 'inv1']]);
});

test('an unpaid proforma bill also moves, then follows the invoice', () => {
  const s = state([proforma()]);
  syncAll(s);
  const inv = finalInvoice();
  inv.payments.push({ amount: 99500, date: '2027-01-20' });
  inv.items.forEach(i => { if (i.outsourced) i.outsourced.delivered = true; });
  s.documents.push(inv);
  syncAll(s);
  assert.deepEqual(gudhal(s).map(b => [b.amount, b.status, b.sourceInvoiceId]), [[113000, 'Pending', 'inv1']]);
  assert.deepEqual(commission(s).map(b => [b.amount, b.sourceInvoiceId]), [[11300, 'inv1']]);
});

test('while the final invoice is still a draft, the proforma keeps its bills', () => {
  const s = state([proforma(), finalInvoice({ status: 'Draft' })]);
  syncAll(s);
  assert.deepEqual(gudhal(s).map(b => [b.amount, b.sourceInvoiceId]), [[33900, 'pf1']]);
});

test('an advance carried into an existing invoice (payment link only) also hands over', () => {
  const inv = finalInvoice({ sourceId: 'other', sourceProformaId: undefined });
  const s = state([proforma()]);
  syncAll(s);
  s.documents.push(inv);
  syncAll(s);
  assert.deepEqual(gudhal(s).map(b => b.sourceInvoiceId), ['inv1']);
});
