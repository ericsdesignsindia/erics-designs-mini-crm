'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CATEGORY, validReferral, invoiceCommission, syncCommissionBills, partnerSummary
} = require('../referral-engine.js');

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = v => Number(v) || 0;
// Mirrors the CRM's totals(): subtotal, discount, tax, total, paid.
function totals(doc) {
  const subtotal = round2((doc.items || []).reduce((s, i) => s + round2(num(i.qty) * num(i.rate)), 0));
  const discount = round2(subtotal * num(doc.discount) / 100);
  const net = round2(subtotal - discount);
  const tax = round2(net * num(doc.tax) / 100);
  const total = round2(net + tax);
  const paid = round2((doc.payments || []).reduce((s, p) => s + num(p.amount), 0));
  return { subtotal, discount, tax, total, paid, balance: round2(total - paid) };
}
const TODAY = '2026-11-21';
const sync = state => syncCommissionBills(state, { today: TODAY, totalsFn: totals });

const invoice = (over = {}) => ({
  id: 'inv1', type: 'Invoice', number: 'ED-0001', status: 'Sent', currency: 'INR',
  client: { name: 'Alpha' }, discount: 0, tax: 0,
  items: [{ name: 'Website', qty: 1, rate: 10000 }],
  referral: { partnerId: 'p1', kind: 'client', type: 'percent', value: 10 },
  payments: [], ...over
});
const stateWith = (doc, extra = {}) => ({ documents: [doc], vendorBills: [], referralPartners: [{ id: 'p1', name: 'Ravi' }], ...extra });
const pay = (amount, date = '2026-11-21') => ({ amount, date });

test('category name', () => {
  assert.equal(CATEGORY, 'Referral commission');
});

test('percent base excludes tax and applies discount', () => {
  const r = invoiceCommission(invoice({ discount: 10, tax: 18 }), totals);
  assert.equal(r.base, 9000);
  assert.equal(r.full, 900);
  assert.equal(r.earned, 0);
});

test('fixed deal scales with paid share', () => {
  const r = invoiceCommission(invoice({ referral: { partnerId: 'p1', kind: 'vendor', type: 'fixed', value: 5000 }, payments: [pay(4000)] }), totals);
  assert.equal(r.full, 5000);
  assert.equal(r.ratio, 0.4);
  assert.equal(r.earned, 2000);
});

test('nothing before payment', () => {
  const state = stateWith(invoice());
  const result = sync(state);
  assert.equal(result.created.length, 0);
  assert.equal(state.vendorBills.length, 0);
});

test('half paid creates bill', () => {
  const state = stateWith(invoice({ payments: [pay(5000, '2026-11-21')] }));
  sync(state);
  assert.equal(state.vendorBills.length, 1);
  const bill = state.vendorBills[0];
  assert.equal(bill.amount, 500);
  assert.equal(bill.category, 'Referral commission');
  assert.equal(bill.vendor, 'Ravi');
  assert.equal(bill.autoReferral, true);
  assert.equal(bill.id, 'rc-inv1-1');
  assert.equal(bill.due, '2026-11-28');
  assert.equal(bill.currency, 'INR');
  assert.equal(bill.status, 'Pending');
  assert.equal(bill.sourceInvoiceId, 'inv1');
  assert.equal(bill.sourceInvoiceNumber, 'ED-0001');
  assert.equal(bill.partnerId, 'p1');
  assert.equal(bill.providerKey, undefined);
});

test('bill grows with next payment', () => {
  const doc = invoice({ payments: [pay(5000)] });
  const state = stateWith(doc);
  sync(state);
  doc.payments.push(pay(5000, '2026-11-25'));
  const result = sync(state);
  assert.equal(state.vendorBills.length, 1);
  assert.equal(state.vendorBills[0].amount, 1000);
  assert.equal(result.updated[0].from, 500);
  assert.equal(state.vendorBills[0].due, '2026-12-02');
});

test('paid bill counts as covered', () => {
  const doc = invoice({ payments: [pay(5000)] });
  const state = stateWith(doc);
  sync(state);
  state.vendorBills[0].status = 'Paid';
  doc.payments.push(pay(5000));
  sync(state);
  assert.equal(state.vendorBills.length, 2);
  const open = state.vendorBills.find(b => b.status !== 'Paid');
  assert.equal(open.amount, 500);
  assert.equal(open.id, 'rc-inv1-2');
});

test('overpayment capped', () => {
  const state = stateWith(invoice({ payments: [pay(12000)] }));
  sync(state);
  assert.equal(state.vendorBills[0].amount, 1000);
});

test('cancelled invoice removes open bill, keeps paid', () => {
  const doc = invoice({ payments: [pay(5000)] });
  const state = stateWith(doc);
  sync(state);
  state.vendorBills[0].status = 'Paid';
  doc.payments.push(pay(5000));
  sync(state);
  doc.status = 'Cancelled';
  const result = sync(state);
  assert.equal(result.removed.length, 1);
  assert.equal(state.vendorBills.length, 1);
  assert.equal(state.vendorBills[0].status, 'Paid');
});

test('invalid deal gives no target', () => {
  const bad = [
    { partnerId: 'p1', type: 'percent', value: 0 },
    { partnerId: 'p1', type: 'percent', value: 150 },
    { partnerId: 'p1', type: 'fixed', value: -5 },
    { partnerId: 'p1', type: 'x', value: 10 },
    { partnerId: '', type: 'percent', value: 10 },
    { partnerId: 'p1', type: 'percent', value: NaN }
  ];
  bad.forEach(referral => {
    assert.equal(validReferral(referral), false);
    assert.equal(invoiceCommission(invoice({ referral, payments: [pay(10000)] }), totals), null);
  });
  assert.equal(validReferral({ partnerId: 'p1', type: 'percent', value: 100 }), true);
});

test('drafts and non-invoices give no target', () => {
  assert.equal(invoiceCommission(invoice({ status: 'Draft', payments: [pay(10000)] }), totals), null);
  assert.equal(invoiceCommission(invoice({ type: 'Quotation' }), totals), null);
});

test('deleted partner creates no bill', () => {
  const state = stateWith(invoice({ payments: [pay(10000)] }), { referralPartners: [] });
  sync(state);
  assert.equal(state.vendorBills.length, 0);
});

test('detached bill counts as covered', () => {
  const state = stateWith(invoice({ payments: [pay(5000)] }));
  state.vendorBills.push({ id: 'x1', vendor: 'Ravi', category: CATEGORY, amount: 300, currency: 'INR', status: 'Pending', sourceInvoiceId: 'inv1', partnerId: 'p1' });
  sync(state);
  const auto = state.vendorBills.filter(b => b.autoReferral);
  assert.equal(auto.length, 1);
  assert.equal(auto[0].amount, 200);
  assert.equal(state.vendorBills.find(b => b.id === 'x1').amount, 300);
});

test('AED invoice bills in AED', () => {
  const state = stateWith(invoice({ currency: 'AED', payments: [pay(10000)] }));
  sync(state);
  assert.equal(state.vendorBills[0].currency, 'AED');
});

test('ignores outsourcing bills', () => {
  const state = stateWith(invoice({ payments: [pay(10000)] }));
  const provider = { id: 'ob-inv1-pixel-1', vendor: 'Pixel', category: 'Outsourced services', amount: 6000, currency: 'INR', status: 'Pending', autoOutsourced: true, sourceInvoiceId: 'inv1', providerKey: 'pixel' };
  state.vendorBills.push(provider);
  sync(state);
  assert.deepEqual(state.vendorBills.find(b => b.id === provider.id), { ...provider });
  assert.equal(state.vendorBills.filter(b => b.category === CATEGORY).length, 1);
});

test('removing the referral removes the open bill', () => {
  const doc = invoice({ payments: [pay(5000)] });
  const state = stateWith(doc);
  sync(state);
  delete doc.referral;
  sync(state);
  assert.equal(state.vendorBills.length, 0);
});

test('partnerSummary splits currency', () => {
  const state = { referralPartners: [{ id: 'p1', name: 'Ravi' }], vendorBills: [
    { vendor: 'Ravi', partnerId: 'p1', category: CATEGORY, amount: 500, currency: 'INR', status: 'Paid' },
    { vendor: 'Ravi', partnerId: 'p1', category: CATEGORY, amount: 300, currency: 'INR', status: 'Pending' },
    { vendor: 'Ravi', partnerId: 'p1', category: CATEGORY, amount: 100, currency: 'AED', status: 'Pending' },
    { vendor: 'Pixel', category: 'Outsourced services', amount: 999, currency: 'INR', status: 'Pending' }
  ] };
  const rows = partnerSummary(state);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { partnerId: 'p1', partner: 'Ravi', currency: 'AED', earned: 100, paid: 0, due: 100 });
  assert.deepEqual(rows[1], { partnerId: 'p1', partner: 'Ravi', currency: 'INR', earned: 800, paid: 500, due: 300 });
});

test('currency change after a paid bill creates no new bill and flags it', () => {
  const doc = invoice({ payments: [pay(10000)] });
  const state = stateWith(doc);
  sync(state);
  state.vendorBills[0].status = 'Paid';
  doc.currency = 'AED';
  const result = sync(state);
  assert.equal(state.vendorBills.length, 1, 'no second bill in AED');
  assert.equal(result.created.length, 0);
  const { reviewInvoice } = require('../referral-engine.js');
  assert.equal(reviewInvoice(state, doc).otherCurrency, true);
  assert.equal(reviewInvoice(stateWith(invoice()), invoice()).otherCurrency, false);
});

test('currency change removes the open bill in the old currency only when a paid one exists elsewhere', () => {
  const doc = invoice({ payments: [pay(5000)] });
  const state = stateWith(doc);
  sync(state); // open INR 500
  doc.currency = 'AED';
  sync(state); // no settled bills: open bill follows to AED
  assert.equal(state.vendorBills.length, 1);
  assert.equal(state.vendorBills[0].currency, 'AED');
});

test('fixed deal from a quotation is split across its invoices by share', () => {
  const ref = { partnerId: 'p1', kind: 'client', type: 'fixed', value: 6000 };
  const quote = { id: 'q1', type: 'Quotation', status: 'Accepted', currency: 'INR', discount: 0, tax: 18, items: [{ qty: 1, rate: 30000 }, { qty: 1, rate: 10000 }], referral: ref, payments: [] };
  const inv1 = invoice({ id: 'i1', sourceId: 'p1x', rootId: 'q1', tax: 18, items: [{ qty: 1, rate: 30000 }], referral: { ...ref }, payments: [pay(35400)] });
  const inv2 = invoice({ id: 'i2', sourceId: 'q1', tax: 18, items: [{ qty: 1, rate: 10000 }], referral: { ...ref }, payments: [pay(11800)] });
  const docs = [quote, inv1, inv2];
  assert.equal(invoiceCommission(inv1, totals, docs).full, 4500);
  assert.equal(invoiceCommission(inv2, totals, docs).full, 1500);
  const state = { documents: docs, vendorBills: [], referralPartners: [{ id: 'p1', name: 'Ravi' }] };
  sync(state);
  assert.equal(state.vendorBills.reduce((s, b) => s + b.amount, 0), 6000, 'total never above the fixed deal');
});

test('fixed deal on an invoice with no quotation stays whole', () => {
  const inv = invoice({ referral: { partnerId: 'p1', type: 'fixed', value: 5000 }, payments: [pay(10000)] });
  assert.equal(invoiceCommission(inv, totals, [inv]).full, 5000);
});

test('quotations never create bills', () => {
  const quote = invoice({ id: 'q2', type: 'Quotation', status: 'Accepted', payments: [pay(10000)] });
  const state = stateWith(quote);
  sync(state);
  assert.equal(state.vendorBills.length, 0);
});

test('percent deal counts only ticked services', () => {
  const doc = invoice({ discount: 10, tax: 18, items: [{ qty: 1, rate: 10000 }, { qty: 1, rate: 5000, referralSkip: true }] });
  const r = invoiceCommission(doc, totals);
  assert.equal(r.base, 9000);
  assert.equal(r.full, 900);
});

test('fixed deal from a quotation splits by ticked services only', () => {
  const ref = { partnerId: 'p1', kind: 'client', type: 'fixed', value: 5000 };
  const quote = { id: 'q3', type: 'Quotation', status: 'Accepted', currency: 'INR', discount: 0, tax: 0, referral: ref, payments: [],
    items: [{ name: 'A', qty: 1, rate: 30000 }, { name: 'B', qty: 1, rate: 10000, referralSkip: true }, { name: 'C', qty: 1, rate: 20000 }] };
  const mk = (id, items) => invoice({ id, sourceId: 'q3', items, referral: { ...ref }, payments: [pay(1)] });
  const docs = [quote, mk('ia', [quote.items[0]]), mk('ib', [quote.items[1]]), mk('ic', [quote.items[2]])];
  assert.equal(invoiceCommission(docs[1], totals, docs).full, 3000);
  assert.equal(invoiceCommission(docs[2], totals, docs).full, 0);
  assert.equal(invoiceCommission(docs[3], totals, docs).full, 2000);
});

test('no ticked services means no bill', () => {
  const state = stateWith(invoice({ items: [{ qty: 1, rate: 10000, referralSkip: true }], payments: [pay(10000)] }));
  sync(state);
  assert.equal(state.vendorBills.length, 0);
});

test('cost deal is a % of the provider cost of ticked outsourced services', () => {
  const doc = invoice({ discount: 10, tax: 18,
    referral: { partnerId: 'p1', kind: 'vendor', type: 'cost', value: 10 },
    items: [
      { name: 'Logo', qty: 1, rate: 24000, outsourced: { provider: 'Sanya', cost: 23000 } },
      { name: 'Identity', qty: 1, rate: 42000, outsourced: { provider: 'Sanya', cost: 30000 }, referralSkip: true },
      { name: 'Web', qty: 1, rate: 42000, outsourced: { provider: 'Eric', cost: 0 } },
      { name: 'SEO', qty: 1, rate: 25000 },
      { name: 'Product', qty: 1, rate: 66000, outsourced: { provider: 'Sanya', cost: 60000 } }
    ] });
  const r = invoiceCommission(doc, totals);
  assert.equal(r.base, 83000);
  assert.equal(r.full, 8300);
});

test('cost deal follows client payments', () => {
  const doc = invoice({ referral: { partnerId: 'p1', kind: 'vendor', type: 'cost', value: 10 },
    items: [{ qty: 1, rate: 10000, outsourced: { provider: 'S', cost: 6000 } }], payments: [pay(5000)] });
  const state = stateWith(doc);
  sync(state);
  assert.equal(state.vendorBills[0].amount, 300);
});

test('cost deal is validated like a percent', () => {
  assert.equal(validReferral({ partnerId: 'p1', type: 'cost', value: 10 }), true);
  assert.equal(validReferral({ partnerId: 'p1', type: 'cost', value: 150 }), false);
  assert.equal(validReferral({ partnerId: 'p1', type: 'cost', value: 0 }), false);
});
