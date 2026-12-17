'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const el = extra => ({ innerHTML: '', id: '', title: '', className: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, ...extra });

function setup() {
  const app = el({ id: 'app' });
  const inputs = {};
  const commits = [];
  const bodyNodes = [];
  const context = {
    db: {
      documents: [{ id: 'q20', type: 'Quotation', number: 'ED-Q-0020', status: 'Sent', date: '2026-12-10', currency: 'INR', client: { name: 'Mistic <Dubai>' },
        items: [{ name: 'Logo', qty: 1, rate: 24000, outsourced: { provider: 'Gudhal Studio', cost: 23000 } }] }],
      vendorBills: [{ id: 'b2', vendor: 'Gudhal Studio', providerKey: 'gudhal-studio', category: 'Outsourced services', amount: 6900, currency: 'INR', status: 'Pending', due: '2027-01-05' }],
      providerTerms: [], vendors: [], recurringExpenses: []
    },
    draft: null, view: 'Vendors', totals: () => ({}),
    uid: () => 'v-new',
    pageHeader: (title, buttons, sub) => `<header><h1>${title}</h1>${buttons || ''}<p>${sub || ''}</p></header>`,
    modal: (title, body, action) => { context.modalTitle = title; context.modalBody = body; context.modalSave = action; },
    closeSaved() {}, toast() {}, confirm: () => true,
    commitChange(work, message) { work(); commits.push(message); return true; },
    HORIZONTAL_MORE_SECTIONS: [], HORIZONTAL_MORE_GROUPS: [{ items: [] }, { items: [] }],
    console: { error(...a) { context.errors.push(a); }, log() {} }, errors: [],
    document: {
      body: { append: n => bodyNodes.push(n) },
      createElement: () => el(),
      querySelectorAll: () => [],
      getElementById: id => (id === 'app' ? app : inputs[id] || bodyNodes.find(n => n.id === id) || null)
    }
  };
  context.window = context;
  context.render = function () { app.innerHTML = 'BASE'; };
  context.nav = function (next) { context.view = next; context.render(); };
  vm.createContext(context);
  ['vendors-engine.js', 'vendors.js'].forEach(f => vm.runInContext(read(f), context));
  return { context, app, inputs, commits };
}

test('Vendors page lists vendors found in the data, escaped, with what is still due', () => {
  const { context, app } = setup();
  context.render();
  assert.ok(!app.innerHTML.includes('BASE'));
  assert.ok(app.innerHTML.includes('Gudhal Studio'));
  assert.ok(app.innerHTML.includes('details not added'));
  assert.ok(app.innerHTML.includes('₹6,900.00'));
  assert.deepEqual(context.errors, []);
});

test('opening a vendor shows jobs and bills to pay; saving details and terms keeps keys and terms aligned', () => {
  const { context, app, inputs, commits } = setup();
  context.crmVendorUi.open('gudhal-studio');
  assert.ok(app.innerHTML.includes('ED-Q-0020'));
  assert.ok(app.innerHTML.includes('Mistic &lt;Dubai&gt;'));
  assert.ok(app.innerHTML.includes("markVendorBillPaid('b2')"));
  assert.ok(app.innerHTML.includes('Add details'));
  context.crmVendorUi.edit('gudhal-studio');
  assert.equal(context.modalTitle, 'Add vendor details');
  Object.assign(inputs, {
    'vd-name': { value: 'Gudhal Design Studio' }, 'vd-type': { value: 'Service provider' }, 'vd-contact': { value: 'Sanya' },
    'vd-phone': { value: '+91 1' }, 'vd-email': { value: '' }, 'vd-gstin': { value: '29abc' }, 'vd-bank': { value: '' },
    'vd-upi': { value: 'gudhal@upi' }, 'vd-terms': { value: 'advance' }, 'vd-pct': { value: '30' }, 'vd-note': { value: '' },
    recordError: { textContent: '' }
  });
  context.modalSave();
  assert.deepEqual(commits, ['Added vendor Gudhal Design Studio']);
  const rec = context.db.vendors[0];
  assert.equal(JSON.stringify(rec.keys), JSON.stringify(['gudhal-studio', 'gudhal-design-studio']));
  assert.equal(rec.gstin, '29ABC');
  assert.equal(JSON.stringify(context.db.providerTerms), JSON.stringify([{ key: 'gudhal-studio', advancePercent: 30 }]));
  assert.ok(app.innerHTML.includes('Gudhal Design Studio'));
  assert.ok(app.innerHTML.includes('30% advance'));
});

test('a bad advance or a duplicate name is refused', () => {
  const { context, inputs, commits } = setup();
  context.crmVendorUi.edit();
  Object.assign(inputs, {
    'vd-name': { value: 'gudhal studio' }, 'vd-type': { value: 'Supplier' }, 'vd-terms': { value: 'payments' }, 'vd-pct': { value: '' },
    recordError: { textContent: '' }
  });
  context.modalSave();
  assert.match(inputs.recordError.textContent, /already listed/);
  inputs['vd-name'].value = 'Acme Prints';
  inputs['vd-terms'].value = 'advance';
  inputs['vd-pct'].value = '120';
  context.modalSave();
  assert.match(inputs.recordError.textContent, /between 1 and 99/);
  assert.deepEqual(commits, []);
});
