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
const status = d => d.status;

function el(extra) {
  return { innerHTML: '', className: '', id: '', title: '', onclick: null, parentNode: null, children: [], remove() {}, ...extra };
}

function setup(viewName, selected) {
  const app = el({ id: 'app', appendChild(child) { app.children.push(child); } });
  const navButtons = [];
  const navEl = el({
    id: 'nav',
    querySelector: sel => {
      const m = /\[title="(.+)"\]/.exec(sel);
      return m ? navButtons.find(b => b.title === m[1]) || null : null;
    },
    append: b => { navButtons.push(b); }
  });
  const outsourced = el({ title: 'Outsourced', after: b => { navButtons.splice(navButtons.indexOf(outsourced) + 1, 0, b); } });
  navButtons.push(el({ title: 'Accounts' }), outsourced, el({ title: 'HR' }));
  const renders = [];
  const overviewBody = el({ id: 'ledgerOverviewBody' });
  const context = {
    db: {
      settings: { name: "Eric's Designs" },
      clients: [{ id: 'c1', name: 'Acme <Co>' }, { id: 'c2', name: 'Beta' }],
      documents: [
        { id: 'i1', type: 'Invoice', number: 'ED-0001', status: 'Sent', currency: 'INR', date: '2026-10-01', due: '2026-10-08', client: { id: 'c1', name: 'Acme <Co>' }, project: 'Site', items: [{ name: 'Site', qty: 1, rate: 10000, outsourced: { provider: 'Pixel Studio', cost: 6000 } }], payments: [{ id: 'p1', date: '2026-10-05', amount: 4000, reference: 'UPI' }] },
        { id: 'i2', type: 'Invoice', number: 'ED-0002', status: 'Sent', currency: 'AED', date: '2026-10-02', due: '2026-12-30', client: { id: 'c1', name: 'Acme <Co>' }, items: [{ name: 'Logo', qty: 1, rate: 500 }], payments: [] },
        { id: 'i3', type: 'Invoice', number: 'ED-0003', status: 'Paid', currency: 'INR', date: '2026-10-03', due: '2026-10-10', client: { id: 'c2', name: 'Beta' }, items: [{ name: 'Logo', qty: 1, rate: 2000 }], payments: [] }
      ]
    },
    draft: null, view: viewName, selectedClient: selected || null, totals, status, today: () => '2026-11-26',
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    pageHeader: title => `<header><h1>${title}</h1></header>`,
    toast() {},
    HORIZONTAL_MORE_SECTIONS: ['HR'],
    HORIZONTAL_MORE_GROUPS: [{ items: [] }, { items: [] }],
    console: { error() {}, log() {} },
    document: {
      addEventListener() {},
      getElementById: id => (id === 'app' ? app : id === 'nav' ? navEl : id === 'ledgerOverviewBody' ? (app.innerHTML.includes('id="ledgerOverviewBody"') ? overviewBody : null) : app.children.find(c => c.id === id) || null),
      createElement: () => el()
    }
  };
  context.window = context;
  context.render = function () { renders.push(1); app.children.length = 0; app.innerHTML = context.view === 'Clients' ? 'CLIENT PROFILE' : 'BASE LISTING'; };
  context.nav = function (next) { context.view = next; context.render(); };
  vm.createContext(context);
  ['ledger-engine.js', 'statement-pdf.js', 'client-ledger.js'].forEach(f => vm.runInContext(read(f), context));
  return { context, app, navButtons, renders, overviewBody };
}

test('client profile shows Ledger section with currency select, dates and table', () => {
  const { context, app } = setup('Clients', 'c1');
  context.render();
  const section = app.children.find(c => c.id === 'clientLedger');
  assert.ok(section, 'section appended');
  const html = section.innerHTML;
  assert.ok(html.includes('Ledger'));
  assert.ok(/<select[^>]*id="clientLedgerCurrency"/.test(html));
  assert.ok(html.includes('<option value="INR"') && html.includes('<option value="AED"'));
  assert.ok(/type="date"[^>]*id="clientLedgerFrom"/.test(html) || /id="clientLedgerFrom"[^>]*type="date"/.test(html));
  assert.ok(/id="clientLedgerTo"/.test(html));
  assert.ok(html.includes('<table'));
  assert.ok(html.includes('ED-0001'));
  assert.ok(html.includes('Overdue'));
  assert.ok(html.includes('Download PDF'));
  assert.ok(html.includes('Acme &lt;Co&gt;') || !html.includes('Acme <Co>'));
  assert.ok(!html.includes('Pixel Studio'), 'no provider data on screen');
  assert.ok(!html.includes('ED-0002'), 'AED invoice not in INR statement');
});

test('currency select switches statement without mixing currencies', () => {
  const { context, app } = setup('Clients', 'c1');
  context.render();
  context.crmClientLedger.set('currency', 'AED');
  const html = app.children.find(c => c.id === 'clientLedger').innerHTML;
  assert.ok(html.includes('ED-0002'));
  assert.ok(!html.includes('ED-0001'));
});

test('marked-paid invoice shows owner note on screen', () => {
  const { context, app } = setup('Clients', 'c2');
  context.render();
  assert.ok(app.children.find(c => c.id === 'clientLedger').innerHTML.includes('Marked paid, no payment recorded'));
});

test('client with no invoices shows empty state, no table', () => {
  const { context, app } = setup('Clients', 'c1');
  context.db.documents.length = 0;
  context.render();
  const html = app.children.find(c => c.id === 'clientLedger').innerHTML;
  assert.ok(html.includes('No invoices or payments'));
  assert.ok(!html.includes('<table'));
});

test('Ledger view shows overview, search, sortable headers and totals per currency', () => {
  const { context, app } = setup('Ledger');
  context.render();
  const html = app.innerHTML;
  assert.ok(!html.includes('BASE LISTING'));
  assert.ok(/id="ledgerSearch"/.test(html));
  assert.ok(html.includes('Acme &lt;Co&gt;') && html.includes('Beta'));
  assert.ok(html.includes('ledger-total-INR') && html.includes('ledger-total-AED'));
  assert.ok(html.includes("crmClientLedger.sort('outstanding')"));
  assert.ok(html.includes("crmClientLedger.open('c1','INR')"));
  assert.ok(!html.includes('Pixel Studio'));
});

test('Ledger view with only INR data does not break on missing AED totals', () => {
  const { context, app } = setup('Ledger');
  context.db.documents = context.db.documents.filter(d => d.currency !== 'AED');
  context.render();
  assert.ok(app.innerHTML.includes('ledger-total-INR'));
  assert.ok(!app.innerHTML.includes('ledger-total-AED'));
});

test('search filters overview rows', () => {
  const { context, overviewBody } = setup('Ledger');
  context.render();
  context.crmClientLedger.search('beta');
  assert.ok(overviewBody.innerHTML.includes('Beta'));
  assert.ok(!overviewBody.innerHTML.includes('Acme'));
});

test('row click handler sets selectedClient, view and renders', () => {
  const { context, renders } = setup('Ledger');
  context.render();
  const before = renders.length;
  context.crmClientLedger.open('c2');
  assert.equal(context.selectedClient, 'c2');
  assert.equal(context.view, 'Clients');
  assert.ok(renders.length > before);
});

test('sidebar button after Outsourced, mobile More entry, nav renders page', () => {
  const { context, app, navButtons } = setup('Ledger');
  context.render();
  const titles = navButtons.map(b => b.title);
  assert.equal(titles.indexOf('Ledger'), titles.indexOf('Outsourced') + 1);
  assert.ok(context.HORIZONTAL_MORE_SECTIONS.includes('Ledger'));
  assert.ok(context.HORIZONTAL_MORE_GROUPS[1].items.includes('Ledger'));
  context.nav('Overview');
  context.nav('Ledger');
  assert.ok(app.innerHTML.includes('ledgerSearch'));
});

test('pdf file name', () => {
  const { context } = setup('Ledger');
  assert.equal(context.crmClientLedger.pdfFileName('Acme / Co', 'INR', '2026-11-30'), 'Statement Acme Co INR 2026-11-30.pdf');
  assert.equal(context.crmClientLedger.pdfFileName('Beta', 'AED', ''), 'Statement Beta AED 2026-11-26.pdf');
});

test('AED overview row opens the AED statement, not INR', () => {
  const { context, app } = setup('Ledger');
  context.render();
  assert.ok(app.innerHTML.includes("crmClientLedger.open('c1','AED')"));
  assert.ok(app.innerHTML.includes("crmClientLedger.open('c1','INR')"));
  context.crmClientLedger.open('c1', 'AED');
  assert.equal(context.view, 'Clients');
  const html = app.children.find(c => c.id === 'clientLedger').innerHTML;
  assert.ok(html.includes('ED-0002') && html.includes('AED 500.00'));
  assert.ok(!html.includes('ED-0001'), 'no INR rows');
  assert.ok(/<option value="AED" selected>/.test(html));
  // PDF and Word downloads read this same state, so they use AED too.
  assert.equal(context.crmClientLedger.state().currency, 'AED');
  assert.equal(context.crmClientLedger.state().clientId, 'c1');
  context.crmClientLedger.open('c1', 'INR');
  assert.equal(context.crmClientLedger.state().currency, 'INR');
  assert.ok(app.children.find(c => c.id === 'clientLedger').innerHTML.includes('ED-0001'));
});

test('overdue summary says it is as of today', () => {
  const { context, app } = setup('Clients', 'c1');
  context.render();
  assert.ok(app.children.find(c => c.id === 'clientLedger').innerHTML.includes('Overdue as of 2026-11-26:'));
});

test('overview has a sort select wired to the sort state', () => {
  const { context, app, overviewBody } = setup('Ledger');
  context.render();
  assert.ok(/<select[^>]*id="ledgerSortSelect"[^>]*aria-label="Sort clients by"/.test(app.innerHTML));
  context.crmClientLedger.sortBy('outstanding:desc');
  assert.ok(/<option value="outstanding:desc" selected>/.test(overviewBody.innerHTML));
  context.crmClientLedger.sortBy('bogus:up');
  assert.ok(/<option value="outstanding:desc" selected>/.test(overviewBody.innerHTML));
});

test('search reuses the cached overview instead of recomputing', () => {
  const { context } = setup('Ledger');
  context.render();
  let calls = 0;
  const original = context.crmLedger.overview;
  context.crmLedger.overview = function () { calls += 1; return original.apply(this, arguments); };
  context.crmClientLedger.search('b');
  context.crmClientLedger.search('be');
  assert.equal(calls, 0);
});
