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

function el(extra) {
  return { innerHTML: '', className: '', id: '', title: '', onclick: null, parentNode: null, ...extra };
}

function setup(viewName) {
  const app = el({ id: 'app' });
  const navButtons = [];
  const navEl = el({
    id: 'nav',
    querySelector: sel => {
      const m = /\[title="(.+)"\]/.exec(sel);
      return m ? navButtons.find(b => b.title === m[1]) || null : null;
    },
    append: b => { navButtons.push(b); }
  });
  const accountsButton = el({ title: 'Accounts', after: b => { navButtons.splice(navButtons.indexOf(accountsButton) + 1, 0, b); } });
  navButtons.push(accountsButton, el({ title: 'HR' }));
  const context = {
    db: {
      documents: [{
        id: 'inv1', type: 'Invoice', number: 'INV-1', status: 'Sent', currency: 'INR', client: { name: 'Acme' },
        items: [{ name: 'Site', qty: 1, rate: 10000, outsourced: { provider: 'Pixel Studio', cost: 6000 } }], payments: [{ amount: 10000 }]
      }],
      vendorBills: [
        { id: 'b1', vendor: 'Pixel Studio', providerKey: 'pixel-studio', category: 'Outsourced services', amount: 3000, currency: 'INR', status: 'Paid', due: '2026-11-01' },
        { id: 'b2', vendor: 'Pixel Studio', providerKey: 'pixel-studio', category: 'Outsourced services', amount: 3000, currency: 'INR', status: 'Pending', due: '2026-12-01', sourceInvoiceNumber: 'INV-1' },
        { id: 'b3', vendor: 'Rent <Co>', category: 'Office', amount: 99, currency: 'INR', status: 'Pending', due: '2026-12-01' }
      ]
    },
    draft: null, view: viewName, financeCategories: [], totals,
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    pageHeader: title => `<header><h1>${title}</h1></header>`,
    HORIZONTAL_MORE_SECTIONS: ['HR'],
    HORIZONTAL_MORE_GROUPS: [{ items: [] }, { items: [] }],
    console: { error() {}, log() {} },
    document: {
      addEventListener() {},
      getElementById: id => (id === 'app' ? app : id === 'nav' ? navEl : null),
      createElement: () => el()
    }
  };
  context.window = context;
  context.render = function () { app.innerHTML = 'BASE LISTING'; };
  context.nav = function (next) { context.view = next; context.render(); };
  vm.createContext(context);
  ['outsourcing-engine.js', 'outsourcing.js', 'outsourced-section.js'].forEach(f => vm.runInContext(read(f), context));
  return { context, app, navButtons };
}

test('Outsourced page renders report, provider summary and open bills', () => {
  const { context, app } = setup('Outsourced');
  context.render();
  const html = app.innerHTML;
  assert.ok(html.includes('Outsourced services &amp; commission'));
  assert.ok(html.includes('outsourcing-report-table'));
  assert.ok(html.includes('Provider summary'));
  assert.ok(html.includes('Pixel Studio'));
  assert.ok(html.includes('Open provider bills'));
  assert.ok(html.includes("markVendorBillPaid('b2')"));
  assert.ok(!html.includes("markVendorBillPaid('b1')"), 'paid bill has no Mark paid');
  assert.ok(!html.includes('Rent'), 'other categories excluded');
  assert.ok(!html.includes('BASE LISTING'));
});

test('nav("Outsourced") renders the page, not a fallback', () => {
  const { context, app } = setup('Overview');
  context.nav('Outsourced');
  assert.equal(context.view, 'Outsourced');
  assert.ok(app.innerHTML.includes('Provider summary'));
});

test('sidebar button after Accounts and mobile More entry', () => {
  const { context, navButtons } = setup('Outsourced');
  context.render();
  const titles = navButtons.map(b => b.title);
  assert.equal(titles.indexOf('Outsourced'), titles.indexOf('Accounts') + 1);
  assert.ok(context.HORIZONTAL_MORE_SECTIONS.includes('Outsourced'));
  assert.ok(context.HORIZONTAL_MORE_GROUPS[1].items.includes('Outsourced'));
});

test('Accounts shows a link, not the full report', () => {
  const { context } = setup('Accounts');
  const anchor = el({ id: 'accounts-vendor-bills' });
  const parent = el({ insertBefore: n => { parent.inserted = n; } });
  anchor.parentNode = parent;
  const getById = context.document.getElementById;
  context.document.getElementById = id => (id === 'accounts-vendor-bills' ? anchor : id === 'outsourcingReport' ? null : getById(id));
  context.render();
  const panel = parent.inserted;
  assert.ok(panel, 'link panel inserted');
  assert.ok(panel.innerHTML.includes('Open Outsourced'));
  assert.ok(panel.innerHTML.includes("nav('Outsourced')"));
  assert.ok(!panel.innerHTML.includes('outsourcing-report-table'));
});

test('Provider payment terms: lists providers and saves an advance percent', () => {
  const { context, app } = setup('Outsourced');
  context.render();
  assert.ok(app.innerHTML.includes('Provider payment terms'));
  assert.ok(app.innerHTML.includes('id="pt-pct-pixel-studio"'));
  assert.ok(app.innerHTML.includes("saveProviderTerms('pixel-studio')"));
  const inputs = { 'pt-mode-pixel-studio': { value: 'advance' }, 'pt-pct-pixel-studio': { value: '30' } };
  const getById = context.document.getElementById;
  context.document.getElementById = id => inputs[id] || getById(id);
  const commits = [];
  context.commitChange = (work, message) => { work(); commits.push(message); return true; };
  context.toast = m => commits.push('toast: ' + m);
  context.saveProviderTerms('pixel-studio');
  assert.deepEqual(JSON.parse(JSON.stringify(context.db.providerTerms)), [{ key: 'pixel-studio', advancePercent: 30 }]);
  assert.deepEqual(commits, ['Payment terms saved for Pixel Studio: 30% advance, balance on delivery']);
  inputs['pt-pct-pixel-studio'].value = '150';
  context.saveProviderTerms('pixel-studio');
  assert.equal(commits.pop(), 'toast: Enter an advance between 1 and 99%.');
  assert.equal(context.db.providerTerms[0].advancePercent, 30);
  inputs['pt-mode-pixel-studio'].value = 'payments';
  context.saveProviderTerms('pixel-studio');
  assert.deepEqual(JSON.parse(JSON.stringify(context.db.providerTerms)), []);
  assert.equal(commits.pop(), 'Payment terms saved for Pixel Studio: follows client payments');
});
