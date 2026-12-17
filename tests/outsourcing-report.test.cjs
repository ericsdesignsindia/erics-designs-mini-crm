'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const totals = doc => {
  const total = round2((doc.items || []).reduce((s, i) => s + Number(i.qty ?? 1) * Number(i.rate || 0), 0));
  const paid = (doc.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  return { total, paid, balance: total - paid };
};
const inv = (id, extra) => Object.assign({
  id, type: 'Invoice', number: id.toUpperCase(), status: 'Sent', currency: 'INR', client: { name: 'Client ' + id },
  items: [{ name: 'Site', qty: 1, rate: 10000, outsourced: { provider: 'Pixel Co', cost: 6000 } }], payments: []
}, extra);

function build(documents, vendorBills) {
  const context = {
    db: { documents, vendorBills }, draft: null, view: 'Accounts', financeCategories: [],
    totals, render() {}, console: { error() {}, log() {} },
    document: { addEventListener() {}, getElementById: () => null }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read('outsourcing-engine.js'), context);
  vm.runInContext(read('outsourcing.js'), context);
  return context.crmOutsourcingReport.buildRows(context.db, totals);
}

test('report rows, partial payment, bill status, exclusions and per-currency totals', () => {
  const docs = [
    inv('a', { payments: [{ amount: 5000 }] }),
    inv('b', { payments: [{ amount: 10000 }] }),
    inv('c', { status: 'Cancelled' }),
    inv('d', { currency: 'AED' }),
    inv('e', { items: [{ name: 'Plain', qty: 1, rate: 500 }] }),
    { id: 'q', type: 'Quotation', items: [], payments: [] }
  ];
  const bills = [
    { autoOutsourced: true, sourceInvoiceId: 'a', amount: 3000, currency: 'INR', status: 'Pending' },
    { autoOutsourced: true, sourceInvoiceId: 'b', amount: 3000, currency: 'INR', status: 'Paid' },
    { autoOutsourced: true, sourceInvoiceId: 'b', amount: 3000, currency: 'INR', status: 'Pending' },
    { autoOutsourced: false, sourceInvoiceId: 'a', amount: 99, currency: 'INR', status: 'Pending' }
  ];
  const { rows, totals: t } = build(docs, bills);
  assert.deepEqual([...rows.map(r => r.id)], ['a', 'b', 'd']);
  const a = rows[0];
  assert.equal(a.price, 10000);
  assert.equal(a.cost, 6000);
  assert.equal(a.commission, 4000);
  assert.equal(a.paidPercent, 50);
  assert.equal(a.earned, 2000);
  assert.equal(a.billStatus, 'Pending ₹3,000.00');
  assert.equal(rows[1].billStatus, 'Paid ₹3,000.00 · Pending ₹3,000.00');
  assert.equal(rows[2].billStatus, 'Not due');
  assert.deepEqual({ ...t.INR }, { price: 20000, cost: 12000, commission: 8000, earned: 6000 });
  assert.deepEqual({ ...t.AED }, { price: 10000, cost: 6000, commission: 4000, earned: 0 });
  assert.deepEqual([...Object.keys(t).sort()], ['AED', 'INR']);
});

test('paid-only bill status', () => {
  const { rows } = build([inv('a', { payments: [{ amount: 10000 }] })], [{ autoOutsourced: true, sourceInvoiceId: 'a', amount: 6000, currency: 'INR', status: 'Paid' }]);
  assert.equal(rows[0].billStatus, 'Paid ₹6,000.00');
  assert.equal(rows[0].note, '');
});

test('bill status formats each bill in its own currency and flags a Paid bill in another currency', () => {
  const { rows } = build(
    [inv('a', { currency: 'AED', items: [{ name: 'Site', qty: 1, rate: 1000, outsourced: { provider: 'Pixel Co', cost: 600 } }], payments: [{ amount: 1000 }] })],
    [
      { autoOutsourced: true, sourceInvoiceId: 'a', providerKey: 'pixel-co', amount: 3000, currency: 'INR', status: 'Paid' },
      { autoOutsourced: true, sourceInvoiceId: 'a', providerKey: 'pixel-co', amount: 600, currency: 'AED', status: 'Pending' }
    ]
  );
  assert.equal(rows[0].billStatus, 'Paid ₹3,000.00 · Pending AED 600.00');
  assert.equal(rows[0].note, 'Provider bill paid in another currency — check');
});

test('detached bills show in bill status; a provider change after payment is flagged', () => {
  const { rows } = build(
    [inv('a', { payments: [{ amount: 10000 }] })],
    [{ sourceInvoiceId: 'a', providerKey: 'pixel-studo', amount: 6000, currency: 'INR', status: 'Paid' }]
  );
  assert.equal(rows[0].billStatus, 'Paid ₹6,000.00');
  assert.equal(rows[0].note, 'Provider changed after payment — check bills');
});

function buildPipeline(documents, vendorBills = []) {
  const context = {
    db: { documents, vendorBills }, draft: null, view: 'Outsourced', financeCategories: [],
    totals, render() {}, console: { error() {}, log() {} },
    document: { addEventListener() {}, getElementById: () => null }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read('outsourcing-engine.js'), context);
  vm.runInContext(read('outsourcing.js'), context);
  const report = context.crmOutsourcingReport;
  return { rows: report.pipelineRows(context.db), html: report.pipelineHtml(report.pipelineRows(context.db)), empty: report.reportHtml({ rows: [], totals: {} }) };
}

test('quotes and proformas not invoiced yet are listed apart, never twice', () => {
  const quote = (id, extra) => inv(id, { type: 'Quotation', number: 'Q-' + id, ...extra });
  const docs = [
    quote('q1'),
    quote('q2', { status: 'Declined' }),
    quote('q3'),
    inv('i3', { rootId: 'q3', sourceId: 'q3' }), // q3 already invoiced: shown once, as the invoice
    quote('q4'),
    inv('p4', { type: 'Proforma', number: 'PF-4', rootId: 'q4', sourceId: 'q4', payments: [{ amount: 5000 }] }),
    quote('q5', { items: [{ name: 'Plain', qty: 1, rate: 100 }] })
  ];
  const { rows, html } = buildPipeline(docs, [{ providerKey: 'pixel co', sourceInvoiceId: 'p4', amount: 3000, currency: 'INR', status: 'Paid' }]);
  assert.equal(JSON.stringify(rows.map(r => [r.id, r.stage])), JSON.stringify([['q1', 'Quotation'], ['p4', 'Proforma']]));
  assert.equal(rows[1].commission, 4000);
  assert.equal(rows[1].billStatus, 'Paid ₹3,000.00');
  assert.ok(html.includes('Not invoiced yet'));
  assert.ok(html.includes('data-os-open="q1"'));
});

test('the empty message says quotes count too', () => {
  const { empty } = buildPipeline([]);
  assert.ok(empty.includes('No invoices with outsourced services yet'));
});
