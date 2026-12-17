'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const totals = doc => {
  const subtotal = round2((doc.items || []).reduce((s, i) => s + Number(i.qty ?? 1) * Number(i.rate || 0), 0));
  const discount = round2(subtotal * Number(doc.discount || 0) / 100);
  const tax = round2((subtotal - discount) * Number(doc.tax || 0) / 100);
  const total = round2(subtotal - discount + tax);
  const paid = (doc.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  return { subtotal, discount, tax, total, paid, balance: total - paid };
};

function el(extra) {
  return { innerHTML: '', className: '', id: '', title: '', onclick: null, parentNode: null, ...extra };
}

function setup(viewName, options = {}) {
  const app = el({ id: 'app', lastElementChild: null, appendChild(node) { this.lastElementChild = node; this.appended = node; } });
  const navButtons = [];
  const navEl = el({
    id: 'nav',
    querySelector: sel => {
      const m = /\[title="(.+)"\]/.exec(sel);
      return m ? navButtons.find(b => b.title === m[1]) || null : null;
    },
    append: b => { navButtons.push(b); }
  });
  const outsourcedButton = el({ title: 'Outsourced', after: b => { navButtons.splice(navButtons.indexOf(outsourcedButton) + 1, 0, b); } });
  navButtons.push(el({ title: 'Accounts' }), outsourcedButton, el({ title: 'HR' }));
  const persisted = [];
  const context = {
    db: {
      documents: [{
        id: 'inv1', type: 'Invoice', number: 'INV-1', status: 'Sent', currency: 'INR', client: { name: 'Acme' },
        items: [{ name: 'Site', qty: 1, rate: 10000 }], payments: [{ amount: 5000, date: '2026-12-01' }],
        referral: { partnerId: 'p1', kind: 'client', type: 'percent', value: 10 }
      }],
      clients: [{ id: 'c1', name: 'Acme' }],
      referralPartners: [{ id: 'p1', name: 'Ravi <R>', phone: '98000', defaultType: 'percent', defaultValue: 10 }],
      vendorBills: [
        { id: 'rc-old-1', vendor: 'Ravi <R>', partnerId: 'p1', category: 'Referral commission', amount: 200, currency: 'INR', status: 'Paid', sourceInvoiceId: 'old' },
        { id: 'b3', vendor: 'Rent', category: 'Office', amount: 99, currency: 'INR', status: 'Pending', due: '2026-12-01' }
      ]
    },
    draft: options.draft || null, view: viewName, financeCategories: ['Office'], totals,
    today: () => '2026-12-14',
    uid: () => 'new-id',
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    pageHeader: (title, buttons) => `<header><h1>${title}</h1>${buttons || ''}</header>`,
    toast() {},
    persist() { persisted.push(JSON.parse(JSON.stringify(context.db.vendorBills))); return true; },
    editVendorBill() {},
    HORIZONTAL_MORE_SECTIONS: ['HR'],
    HORIZONTAL_MORE_GROUPS: [{ items: [] }, { items: [] }],
    setTimeout() {},
    console: { error(...args) { context.errors.push(args); }, log() {} },
    errors: [],
    document: {
      activeElement: null,
      addEventListener() {},
      getElementById: id => (id === 'app' ? app : id === 'nav' ? navEl : null),
      createElement: () => el()
    }
  };
  context.window = context;
  context.render = function () { app.innerHTML = 'BASE LISTING'; };
  context.nav = function (next) { context.view = next; context.render(); };
  vm.createContext(context);
  ['referral-engine.js', 'referral-commission.js'].forEach(f => vm.runInContext(read(f), context));
  return { context, app, navButtons, persisted };
}

test('adds the Referral commission expense category', () => {
  const { context } = setup('Overview');
  assert.ok(context.financeCategories.includes('Referral commission'));
});

test('Commissions page renders partners, summary, open bills and invoices', () => {
  const { context, app } = setup('Commissions');
  context.persist(); // creates the 500 bill for INV-1
  context.render();
  const html = app.innerHTML;
  assert.ok(!html.includes('BASE LISTING'));
  assert.ok(html.includes('Referral partners'));
  assert.ok(html.includes('Ravi &lt;R&gt;'), 'partner name escaped');
  assert.ok(!html.includes('Ravi <R>'));
  assert.ok(html.includes('Partner summary'));
  assert.ok(html.includes('Open commission bills'));
  assert.ok(html.includes("markVendorBillPaid('rc-inv1-1')"));
  assert.ok(!html.includes("markVendorBillPaid('rc-old-1')"), 'paid bill has no Mark paid');
  assert.ok(html.includes('INV-1'));
  assert.ok(!html.includes('Rent'), 'other bills excluded');
});

test('persist creates the commission bill before saving', () => {
  const { context, persisted } = setup('Overview');
  context.persist();
  const bill = persisted[0].find(b => b.id === 'rc-inv1-1');
  assert.ok(bill, 'bill was in the saved state');
  assert.equal(bill.amount, 500);
});

test('persist still saves when the sync throws', () => {
  const { context, persisted } = setup('Overview');
  context.crmReferral.syncCommissionBills = () => { throw new Error('boom'); };
  assert.equal(context.persist(), true);
  assert.equal(persisted.length, 1);
});

test('sidebar button after Outsourced and mobile More entry', () => {
  const { context, navButtons } = setup('Commissions');
  context.render();
  const titles = navButtons.map(b => b.title);
  assert.equal(titles.indexOf('Commissions'), titles.indexOf('Outsourced') + 1);
  assert.ok(context.HORIZONTAL_MORE_SECTIONS.includes('Commissions'));
  assert.ok(context.HORIZONTAL_MORE_GROUPS[1].items.includes('Commissions'));
});

test('editor panel shows on invoices, not on other documents', () => {
  const invoice = { id: 'd1', type: 'Invoice', currency: 'INR', client: { name: 'Acme' }, items: [{ qty: 1, rate: 10000 }], payments: [], referral: { partnerId: 'p1', kind: 'client', type: 'percent', value: 10 } };
  const { app } = setup('Documents', { draft: invoice });
  const html = app.appended && app.appended.innerHTML;
  assert.ok(html && html.includes('Referral commission'));
  assert.ok(html.includes('Commission ₹1,000.00'));
  const quote = setup('Documents', { draft: { ...invoice, type: 'Contract' } });
  assert.equal(quote.app.appended, undefined);
});


test('pages load the engine before the module, both before the Fernly theme', () => {
  for (const page of ['classic.html', 'index.html']) {
    const html = read(page);
    const engine = html.indexOf('./referral-engine.js?v=');
    const ui = html.indexOf('./referral-commission.js?v=');
    const theme = html.indexOf('./fernly-theme.js?v=');
    assert.ok(engine > 0 && ui > engine && theme > ui, page);
  }
  const sync = read('scripts/sync-dist.cjs');
  assert.ok(sync.includes("'referral-engine.js'"));
  assert.ok(sync.includes("'referral-commission.js'"));
});

test('client default is saved only when ticked, on save, in referralDefaults', () => {
  const doc = { id: 'd9', type: 'Invoice', currency: 'INR', client: { name: 'Acme' }, items: [{ qty: 1, rate: 1000 }], payments: [], referral: { partnerId: 'p1', kind: 'client', type: 'percent', value: 10 } };
  const { context } = setup('Documents', { draft: doc });
  context.persist();
  assert.equal((context.db.referralDefaults || []).length, 0, 'not ticked: no default');
  context.crmReferralUi.markDefault(doc, true);
  context.persist();
  assert.equal((context.db.referralDefaults || []).length, 0, 'not saved yet: draft not in documents');
  context.db.documents.push(JSON.parse(JSON.stringify(doc)));
  context.persist();
  const d = context.db.referralDefaults;
  assert.equal(d.length, 1);
  assert.equal(d[0].client, 'acme');
  assert.equal(d[0].value, 10);
  assert.equal(doc.client.referral, undefined, 'never stored on the client object');
});

test('one-off deal change and old invoices never touch the default', () => {
  const doc = { id: 'd8', type: 'Invoice', currency: 'INR', client: { name: 'Acme' }, items: [{ qty: 1, rate: 1000 }], payments: [], referral: { partnerId: 'p1', kind: 'client', type: 'percent', value: 5 } };
  const { context } = setup('Documents', { draft: doc });
  context.db.referralDefaults = [{ id: 'rd1', client: 'acme', partnerId: 'p1', kind: 'client', type: 'percent', value: 10 }];
  context.db.documents.push(JSON.parse(JSON.stringify(doc)));
  context.persist();
  assert.equal(context.db.referralDefaults[0].value, 10);
});

test('new invoice uses referralDefaults', () => {
  const draft = { id: 'd7', type: 'Invoice', currency: 'INR', client: { name: 'ACME ' }, items: [{ qty: 1, rate: 2000 }], payments: [] };
  const { context } = setup('Documents', { draft });
  context.db.referralDefaults = [{ id: 'rd1', client: 'acme', partnerId: 'p1', kind: 'vendor', type: 'fixed', value: 300 }];
  context.render();
  assert.deepEqual({ ...context.draft.referral }, { partnerId: 'p1', kind: 'vendor', type: 'fixed', value: 300 });
});

test('panel shows on quotations and proformas too', () => {
  for (const type of ['Quotation', 'Proforma']) {
    const doc = { id: 'q-' + type, type, currency: 'INR', client: { name: 'Acme' }, items: [{ qty: 1, rate: 10000 }], payments: [], referral: { partnerId: 'p1', kind: 'client', type: 'percent', value: 10 } };
    const { app } = setup('Documents', { draft: doc });
    const html = app.appended && app.appended.innerHTML;
    assert.ok(html && html.includes('Referral commission'), type);
    assert.ok(html.includes('carries to the invoice'), type);
  }
});

test('panel lists each service with a commission tick', () => {
  const doc = { id: 'd5', type: 'Quotation', currency: 'INR', client: { name: 'Acme' }, payments: [],
    items: [{ name: 'Logo <b>', qty: 1, rate: 10000 }, { name: 'SEO', qty: 1, rate: 5000, referralSkip: true }],
    referral: { partnerId: 'p1', kind: 'client', type: 'percent', value: 10 } };
  const { app } = setup('Documents', { draft: doc });
  const html = app.appended.innerHTML;
  assert.ok(html.includes('data-rc-line="0" checked'));
  assert.ok(html.includes('data-rc-line="1" '));
  assert.ok(!html.includes('data-rc-line="1" checked'));
  assert.ok(html.includes('Logo &lt;b&gt;'));
  assert.ok(html.includes('Commission ₹1,000.00'));
  assert.ok(html.includes('1 of 2 services'));
});

test('panel offers % of provider cost and shows each line cost', () => {
  const doc = { id: 'd6', type: 'Quotation', currency: 'INR', client: { name: 'Acme' }, payments: [],
    items: [{ name: 'Logo', qty: 1, rate: 24000, outsourced: { provider: 'S', cost: 23000 } }, { name: 'SEO', qty: 1, rate: 25000 }],
    referral: { partnerId: 'p1', kind: 'vendor', type: 'cost', value: 10 } };
  const { app } = setup('Documents', { draft: doc });
  const html = app.appended.innerHTML;
  assert.ok(html.includes('<option value="cost" selected>% of provider cost</option>'));
  assert.ok(html.includes('Commission ₹2,300.00'));
  assert.ok(html.includes('Cost ₹23,000.00'));
  assert.ok(html.includes('Not outsourced'));
});

test('Commissions page lists quotes not invoiced yet with their own deal', () => {
  const { context, app } = setup('Commissions');
  context.db.documents.push(
    { id: 'q1', type: 'Quotation', number: 'Q-1', status: 'Sent', currency: 'INR', client: { name: 'Mistic' },
      items: [{ name: 'Logo', qty: 1, rate: 24000, outsourced: { provider: 'Gudhal', cost: 20000 } }], payments: [],
      referral: { partnerId: 'p1', kind: 'vendor', type: 'cost', value: 10 } },
    { id: 'q2', type: 'Quotation', number: 'Q-2', status: 'Sent', currency: 'INR', client: { name: 'Acme' },
      items: [{ name: 'Site', qty: 1, rate: 10000 }], payments: [],
      referral: { partnerId: 'p1', kind: 'client', type: 'percent', value: 10 } }
  );
  context.db.documents[0].rootId = 'q2'; // INV-1 was made from Q-2, so Q-2 is not listed again
  context.render();
  const html = app.innerHTML;
  assert.ok(html.includes('Jobs with commission'));
  assert.ok(html.includes('Q-1'));
  assert.ok(!html.includes('Q-2'));
  assert.ok(html.includes('10% of provider cost'));
  assert.ok(html.includes('₹2,000.00'));
  assert.ok(html.includes('Quotation'));
  assert.ok(html.includes('Default deal'));
});

test('a % of provider cost deal picks "Introduced a vendor"; the reason stays editable', () => {
  const { context } = setup('Overview');
  const kind = context.crmReferralUi.reasonFor;
  // New partner pick: a provider-cost deal means a vendor, anything else a client.
  assert.equal(kind(undefined, 'cost', false), 'vendor');
  assert.equal(kind(undefined, 'percent', false), 'client');
  // Switching the deal to provider cost moves the reason to vendor.
  assert.equal(kind('client', 'cost', true), 'vendor');
  // Other edits keep what the user chose, even "Brought the client" on a cost deal.
  assert.equal(kind('client', 'cost', false), 'client');
  assert.equal(kind('vendor', 'percent', true), 'vendor');
});
