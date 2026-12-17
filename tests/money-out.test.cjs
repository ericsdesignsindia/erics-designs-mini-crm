'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const { summary } = require('../money-out.js');
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const totals = doc => {
  const total = round2((doc.items || []).reduce((s, i) => s + Number(i.qty ?? 1) * Number(i.rate || 0), 0));
  const paid = (doc.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  return { total, paid, balance: total - paid };
};
const invoice = extra => ({ id: 'inv1', type: 'Invoice', number: 'ED-0100', status: 'Sent', currency: 'INR',
  items: [{ name: 'Branding', qty: 1, rate: 199000 }], payments: [{ amount: 99500, date: '2026-12-15' }], ...extra });
const bills = () => [
  { id: 'os1', vendor: 'Gudhal', category: 'Outsourced services', autoOutsourced: true, providerKey: 'gudhal', sourceInvoiceId: 'inv1', amount: 56500, currency: 'INR', status: 'Pending', due: '2026-12-22' },
  { id: 'rc-inv1-1', vendor: 'Sanya Sheikh', category: 'Referral commission', autoReferral: true, partnerId: 'p1', sourceInvoiceId: 'inv1', amount: 5650, currency: 'INR', status: 'Paid', due: '2026-12-22' },
  { id: 'other', vendor: 'Rent', category: 'Office', amount: 9000, currency: 'INR', status: 'Pending' },
  { id: 'os-other-inv', vendor: 'Gudhal', category: 'Outsourced services', sourceInvoiceId: 'inv2', amount: 1000, currency: 'INR', status: 'Pending' }
];

test('lists only the bills raised from this invoice, providers first', () => {
  const s = summary({ vendorBills: bills() }, invoice(), totals);
  assert.deepEqual(s.rows.map(r => [r.id, r.kind]), [['os1', 'provider'], ['rc-inv1-1', 'commission']]);
});

test('owed, paid and due per row, and what Eric keeps so far', () => {
  const s = summary({ vendorBills: bills() }, invoice(), totals);
  assert.deepEqual(s.rows.map(r => [r.owed, r.paid, r.due]), [[56500, 0, 56500], [5650, 5650, 0]]);
  assert.equal(s.total, 199000);
  assert.equal(s.clientPaid, 99500);
  assert.equal(s.out, 62150);
  assert.equal(s.paidOut, 5650);
  assert.equal(s.kept, 37350);
});

test('several bills to one provider add up on one row', () => {
  const list = bills();
  list[0].status = 'Paid';
  list.push({ id: 'os2', vendor: 'Gudhal', category: 'Outsourced services', autoOutsourced: true, providerKey: 'gudhal', sourceInvoiceId: 'inv1', amount: 56500, currency: 'INR', status: 'Pending', due: '2027-01-10' });
  const row = summary({ vendorBills: list }, invoice(), totals).rows[0];
  assert.deepEqual([row.name, row.owed, row.paid, row.due, row.openBillIds], ['Gudhal', 113000, 56500, 56500, ['os2']]);
  assert.equal(row.nextDue, '2027-01-10');
});

test('a bill in another currency is shown but kept out of the sums', () => {
  const list = bills();
  list[1].currency = 'AED';
  const s = summary({ vendorBills: list }, invoice(), totals);
  assert.equal(s.out, 56500);
  assert.equal(s.otherCurrency.length, 1);
  assert.equal(s.otherCurrency[0].currency, 'AED');
});

test('an invoice with no bills yet says so', () => {
  const s = summary({ vendorBills: [] }, invoice({ payments: [] }), totals);
  assert.deepEqual(s.rows, []);
  assert.equal(s.kept, 0);
});

// ---- Editor panel ----
function setup(draftDoc, vendorBills) {
  const panels = [];
  const app = {
    id: 'app', children: [],
    insertBefore(node, ref) { this.children = this.children.filter(c => c !== node); const i = this.children.indexOf(ref); i < 0 ? this.children.push(node) : this.children.splice(i, 0, node); node.parentNode = this; },
    appendChild(node) { this.children = this.children.filter(c => c !== node); this.children.push(node); node.parentNode = this; }
  };
  const outsourcing = { id: 'outsourcingPanel', parentNode: app };
  app.children.push(outsourcing);
  Object.defineProperty(outsourcing, 'nextElementSibling', { get: () => app.children[app.children.indexOf(outsourcing) + 1] || null });
  const context = {
    db: { documents: [draftDoc], vendorBills }, draft: draftDoc, totals, console,
    document: {
      getElementById: id => id === 'app' ? app : id === 'outsourcingPanel' ? outsourcing : app.children.find(c => c.id === id) || null,
      createElement: () => { const p = { id: '', className: '', innerHTML: '', remove() { app.children = app.children.filter(c => c !== p); } }; panels.push(p); return p; }
    },
    render() {}
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'money-out.js'), 'utf8'), context);
  context.render();
  return { app, context, panel: () => app.children.find(c => c.id === 'moneyOutPanel') };
}

test('panel sits after Outsourced services on an invoice, with Mark paid only on open bills', () => {
  const { app, panel } = setup(invoice(), bills());
  assert.equal(app.children[1], panel());
  const html = panel().innerHTML;
  assert.ok(html.includes('Money out on this invoice'));
  assert.ok(html.includes('₹99,500.00'));
  assert.ok(html.includes('Gudhal'));
  assert.ok(html.includes("markVendorBillPaid('os1')"));
  assert.ok(!html.includes("markVendorBillPaid('rc-inv1-1')"));
  assert.ok(html.includes('₹37,350.00'));
  assert.ok(!html.includes('Rent'));
});

test('panel escapes names and is absent on quotations', () => {
  const list = bills();
  list[0].vendor = '<b>Gud</b>';
  assert.ok(setup(invoice(), list).panel().innerHTML.includes('&lt;b&gt;Gud&lt;/b&gt;'));
  assert.equal(setup(invoice({ type: 'Quotation' }), bills()).panel(), undefined);
});

test('an unsaved invoice explains when bills appear', () => {
  const doc = invoice({ id: 'new-inv' });
  const { context, panel } = setup(doc, bills());
  context.db.documents = [];
  context.render();
  assert.ok(panel().innerHTML.includes('Bills appear here once the invoice is saved and the client pays.'));
});

test('a proforma shows its advance against the full deal value, and its bills', () => {
  const pf = invoice({ id: 'pf1', type: 'Proforma', number: 'ED-PF-0007', items: [{ name: 'Branding', qty: 1, rate: 199000, proformaAmount: 99500 }] });
  const list = bills().map(b => (b.sourceInvoiceId === 'inv1' ? { ...b, sourceInvoiceId: 'pf1' } : b));
  const { panel } = setup(pf, list);
  const html = panel().innerHTML;
  assert.ok(html.includes('Money out on this proforma'));
  assert.ok(html.includes('₹99,500.00</b> of ₹1,99,000.00'));
  assert.ok(html.includes("markVendorBillPaid('os1')"));
});
