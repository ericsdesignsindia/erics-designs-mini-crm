'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { clientStatement, clientCurrencies, overview } = require('../ledger-engine.js');

const num = v => Number(v) || 0;
const totalsFn = doc => {
  const total = (doc.items || []).reduce((s, i) => s + num(i.qty) * num(i.rate), 0);
  const paid = (doc.payments || []).reduce((s, p) => s + num(p.amount), 0);
  return { total, paid, balance: total - paid };
};
const statusFn = doc => doc.status;
const TODAY = '2026-11-26';
const opts = (over = {}) => ({ currency: 'INR', today: TODAY, totalsFn, statusFn, ...over });

const client = { id: 'c1', name: 'Alpha' };
const inv = (over = {}) => ({
  id: 'i1', type: 'Invoice', number: 'ED-0001', status: 'Sent', currency: 'INR',
  client: { id: 'c1', name: 'Alpha' }, date: '2026-11-01', due: '2026-12-31',
  project: 'Logo', items: [{ name: 'Logo', qty: 1, rate: 12000 }], payments: [], ...over
});
const stateOf = (...documents) => ({ clients: [client], documents });

test('invoice and payment running balance', () => {
  const s = stateOf(inv({ payments: [{ id: 'p1', date: '2026-11-05', amount: 5000, reference: 'UPI' }] }));
  const r = clientStatement(s, 'c1', opts());
  assert.equal(r.currency, 'INR');
  assert.equal(r.opening, 0);
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows.map(x => x.kind), ['invoice', 'payment']);
  assert.deepEqual(r.rows.map(x => x.balance), [12000, 7000]);
  assert.equal(r.rows[0].charged, 12000);
  assert.equal(r.rows[0].details, 'Invoice · Logo');
  assert.equal(r.rows[1].paid, 5000);
  assert.equal(r.rows[1].details, 'Payment · UPI');
  assert.deepEqual(r.totals, { charged: 12000, paid: 5000, balance: 7000 });
});

test('invoice details fall back to first item name; payment without reference', () => {
  const s = stateOf(inv({ project: '', payments: [{ id: 'p1', date: '2026-11-05', amount: 1 }] }));
  const r = clientStatement(s, 'c1', opts());
  assert.equal(r.rows[0].details, 'Invoice · Logo');
  assert.equal(r.rows[1].details, 'Payment · Payment');
});

test('invoice sorts before payment on the same date', () => {
  const s = stateOf(inv({ payments: [{ id: 'p1', date: '2026-11-01', amount: 100 }] }));
  const r = clientStatement(s, 'c1', opts());
  assert.deepEqual(r.rows.map(x => x.kind), ['invoice', 'payment']);
});

test('separates currencies', () => {
  const s = stateOf(
    inv(),
    inv({ id: 'i2', number: 'ED-0002', currency: 'AED', items: [{ name: 'Web', qty: 1, rate: 500 }] })
  );
  assert.deepEqual(clientCurrencies(s, 'c1'), ['INR', 'AED']);
  const inr = clientStatement(s, 'c1', opts({ currency: 'INR' }));
  const aed = clientStatement(s, 'c1', opts({ currency: 'AED' }));
  assert.equal(inr.totals.charged, 12000);
  assert.equal(aed.totals.charged, 500);
  assert.equal(aed.currency, 'AED');
  const o = overview(s, { today: TODAY, totalsFn, statusFn });
  assert.equal(o.rows.length, 2);
  assert.equal(o.totals.INR.invoiced, 12000);
  assert.equal(o.totals.AED.invoiced, 500);
});

test('missing currency counts as INR', () => {
  const d = inv(); delete d.currency;
  assert.equal(clientStatement(stateOf(d), 'c1', opts()).totals.charged, 12000);
  assert.deepEqual(clientCurrencies(stateOf(d), 'c1'), ['INR']);
});

const proforma = (over = {}) => ({
  id: 'pf1', type: 'Proforma', number: 'ED-P-0001', status: 'Sent', currency: 'INR',
  client: { id: 'c1', name: 'Alpha' }, date: '2026-10-20', items: [{ name: 'Logo', qty: 1, rate: 12000 }],
  payments: [{ id: 'p1', date: '2026-10-21', amount: 2000, reference: 'Advance' }], ...over
});

test('advance counted once', () => {
  const pf = proforma({ status: 'Cancelled' });
  const copy = { ...structuredClone(pf.payments[0]), sourceProformaId: 'pf1' };
  const s = stateOf(pf, inv({ sourceProformaId: 'pf1', payments: [copy] }));
  const r = clientStatement(s, 'c1', opts());
  const paid = r.rows.filter(x => x.paid);
  assert.equal(paid.length, 1);
  assert.equal(paid[0].paid, 2000);
  assert.equal(r.totals.paid, 2000);
  assert.equal(r.totals.balance, 10000);
});

test('advance counted once when ids differ (same date and amount)', () => {
  const pf = proforma({ status: 'Cancelled' });
  const s = stateOf(pf, inv({ payments: [{ id: 'other', date: '2026-10-21', amount: 2000, reference: 'Advance', sourceProformaId: 'pf1' }] }));
  const r = clientStatement(s, 'c1', opts());
  assert.equal(r.rows.filter(x => x.paid).length, 1);
  assert.equal(r.totals.paid, 2000);
});

test('advance before invoice goes negative', () => {
  const r = clientStatement(stateOf(proforma()), 'c1', opts());
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].kind, 'advance');
  assert.equal(r.rows[0].details, 'Advance received (ED-P-0001)');
  assert.equal(r.rows[0].paid, 2000);
  assert.equal(r.rows[0].balance, -2000);
  assert.equal(r.totals.balance, -2000);
  assert.deepEqual(clientCurrencies(stateOf(proforma()), 'c1'), ['INR']);
});

test('proforma without payments is never a charge', () => {
  const r = clientStatement(stateOf(proforma({ payments: [] })), 'c1', opts());
  assert.equal(r.rows.length, 0);
  assert.deepEqual(clientCurrencies(stateOf(proforma({ payments: [] })), 'c1'), []);
});

test('opening balance', () => {
  const s = stateOf(
    inv({ payments: [{ id: 'p1', date: '2026-11-05', amount: 5000 }] }),
    inv({ id: 'i2', number: 'ED-0002', date: '2026-11-20', items: [{ name: 'X', qty: 1, rate: 3000 }] })
  );
  const r = clientStatement(s, 'c1', opts({ from: '2026-11-10', to: '2026-11-30' }));
  assert.equal(r.opening, 7000);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].balance, 10000);
  assert.deepEqual(r.totals, { charged: 3000, paid: 0, balance: 10000 });
  const inclusive = clientStatement(s, 'c1', opts({ from: '2026-11-05', to: '2026-11-05' }));
  assert.equal(inclusive.opening, 12000);
  assert.equal(inclusive.rows.length, 1);
  assert.equal(inclusive.rows[0].kind, 'payment');
});

test('draft and cancelled invoices excluded', () => {
  const s = stateOf(inv({ status: 'Draft' }), inv({ id: 'i2', status: 'Cancelled' }), inv({ id: 'i3', number: 'ED-0003' }));
  const r = clientStatement(s, 'c1', opts());
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].number, 'ED-0003');
});

test('quotations excluded', () => {
  const q = { ...inv(), type: 'Quotation', payments: [{ id: 'p', date: '2026-11-02', amount: 1 }] };
  const r = clientStatement(stateOf(q), 'c1', opts());
  assert.equal(r.rows.length, 0);
  assert.deepEqual(clientCurrencies(stateOf(q), 'c1'), []);
});

test('other clients excluded; client matched by name when id missing', () => {
  const other = inv({ id: 'i9', client: { id: 'c2', name: 'Beta' } });
  const byName = inv({ id: 'i8', number: 'ED-0008', client: { name: 'Alpha' } });
  const r = clientStatement({ clients: [client, { id: 'c2', name: 'Beta' }], documents: [other, byName] }, 'c1', opts());
  assert.deepEqual(r.rows.map(x => x.number), ['ED-0008']);
});

test('marked paid without payment', () => {
  const r = clientStatement(stateOf(inv({ status: 'Paid' })), 'c1', opts());
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].charged, 12000);
  assert.equal(r.rows[0].note, 'Marked paid, no payment recorded — check');
  assert.equal(r.totals.balance, 12000);
});

test('paid with payments has no note', () => {
  const r = clientStatement(stateOf(inv({ status: 'Paid', payments: [{ id: 'p', date: '2026-11-02', amount: 12000 }] })), 'c1', opts());
  assert.equal(r.rows[0].note, undefined);
});

test('overdue', () => {
  const s = stateOf(
    inv({ due: '2026-11-10', payments: [{ id: 'p', date: '2026-11-05', amount: 2000 }] }),
    inv({ id: 'i2', number: 'ED-0002', due: '2026-11-01', items: [{ name: 'X', qty: 1, rate: 1000 }] }),
    inv({ id: 'i3', number: 'ED-0003', due: '2026-11-26' }),
    inv({ id: 'i4', number: 'ED-0004', due: '2026-10-01', payments: [{ id: 'q', date: '2026-10-02', amount: 12000 }] })
  );
  const r = clientStatement(s, 'c1', opts());
  assert.equal(r.overdue.amount, 11000);
  assert.equal(r.overdue.since, '2026-11-01');
  assert.equal(r.rows.find(x => x.number === 'ED-0001' && x.kind === 'invoice').overdue, true);
  assert.equal(r.rows.find(x => x.number === 'ED-0003').overdue, undefined);
  assert.equal(r.rows.find(x => x.number === 'ED-0004' && x.kind === 'invoice').overdue, undefined);
});

test('no overdue gives zero and empty since', () => {
  const r = clientStatement(stateOf(inv()), 'c1', opts());
  assert.deepEqual(r.overdue, { amount: 0, since: '' });
});

test('overview totals per currency', () => {
  const beta = { id: 'c2', name: 'Beta' };
  const s = {
    clients: [client, beta],
    documents: [
      inv({ due: '2026-11-10', payments: [{ id: 'p', date: '2026-11-05', amount: 5000 }] }),
      inv({ id: 'i2', number: 'ED-0002', client: { id: 'c2', name: 'Beta' }, currency: 'AED', items: [{ name: 'W', qty: 2, rate: 500 }], due: '2026-12-31', payments: [{ id: 'q', date: '2026-11-15', amount: 400 }] }),
      inv({ id: 'i3', number: 'ED-0003', client: { id: 'c2', name: 'Beta' }, items: [{ name: 'Z', qty: 1, rate: 100 }], status: 'Draft' })
    ]
  };
  const o = overview(s, { today: TODAY, totalsFn, statusFn });
  assert.equal(o.rows.length, 2);
  const a = o.rows.find(x => x.clientId === 'c1');
  assert.deepEqual(a, { clientId: 'c1', name: 'Alpha', currency: 'INR', invoiced: 12000, paid: 5000, outstanding: 7000, overdue: 7000, lastPayment: '2026-11-05' });
  const b = o.rows.find(x => x.clientId === 'c2');
  assert.equal(b.currency, 'AED');
  assert.equal(b.outstanding, 600);
  assert.equal(b.overdue, 0);
  assert.equal(b.lastPayment, '2026-11-15');
  assert.deepEqual(o.totals.INR, { invoiced: 12000, paid: 5000, outstanding: 7000, overdue: 7000 });
  assert.deepEqual(o.totals.AED, { invoiced: 1000, paid: 400, outstanding: 600, overdue: 0 });
});

test('overview counts advance once and includes advance-only clients', () => {
  const pf = proforma({ status: 'Cancelled' });
  const copy = { ...structuredClone(pf.payments[0]), sourceProformaId: 'pf1' };
  const advOnly = proforma({ id: 'pf2', number: 'ED-P-0002', client: { id: 'c2', name: 'Beta' }, payments: [{ id: 'z', date: '2026-11-02', amount: 700 }] });
  const s = { clients: [client, { id: 'c2', name: 'Beta' }], documents: [pf, inv({ payments: [copy] }), advOnly] };
  const o = overview(s, { today: TODAY, totalsFn, statusFn });
  assert.equal(o.rows.find(x => x.clientId === 'c1').paid, 2000);
  const b = o.rows.find(x => x.clientId === 'c2');
  assert.equal(b.invoiced, 0);
  assert.equal(b.paid, 700);
  assert.equal(b.outstanding, -700);
});

// Port of billing.js status() (today fixed to TODAY): a stored 'Paid' with no payments and a past due date reads 'Overdue'.
const realStatus = d => {
  if (d.type === 'Quotation') return d.status;
  if (d.status === 'Cancelled') return 'Cancelled';
  const t = totalsFn(d);
  if (t.balance <= 0 && t.total > 0) return 'Paid';
  if (d.status === 'Draft') return 'Draft';
  if (d.due < TODAY && t.balance > 0) return 'Overdue';
  return t.paid > 0 ? 'Part paid' : d.status;
};

test('marked paid without payment is flagged under the real status() with a past due date', () => {
  const d = inv({ status: 'Paid', due: '2026-10-01' });
  assert.equal(realStatus(d), 'Overdue');
  const r = clientStatement(stateOf(d), 'c1', opts({ statusFn: realStatus }));
  assert.equal(r.rows[0].note, 'Marked paid, no payment recorded — check');
  assert.equal(r.rows[0].charged, 12000);
  assert.equal(r.rows[0].overdue, true);
  assert.equal(r.totals.balance, 12000);
  assert.deepEqual(r.overdue, { amount: 12000, since: '2026-10-01' });
});

test('invoice with no project and no items prints just Invoice', () => {
  const r = clientStatement({ clients: [client], documents: [inv({ project: '', items: [] })] }, 'c1', opts());
  assert.equal(r.rows[0].details, 'Invoice');
});

test('overview of 800 clients and 4000 documents runs under 500 ms', () => {
  const clients = Array.from({ length: 800 }, (_, i) => ({ id: 'c' + i, name: 'Client ' + i }));
  const documents = Array.from({ length: 4000 }, (_, i) => inv({
    id: 'd' + i, number: 'ED-' + i, client: { id: 'c' + (i % 800), name: 'Client ' + (i % 800) },
    items: [{ name: 'x', qty: 1, rate: 100 }], payments: i % 2 ? [{ date: '2026-11-02', amount: 40 }] : []
  }));
  const trivial = doc => ({ total: 100, paid: (doc.payments || []).length ? 40 : 0, balance: (doc.payments || []).length ? 60 : 100 });
  const started = Date.now();
  const result = overview({ clients, documents }, { today: TODAY, totalsFn: trivial, statusFn });
  const elapsed = Date.now() - started;
  assert.equal(result.rows.length, 800);
  assert.equal(result.totals.INR.invoiced, 400000);
  assert.ok(elapsed < 500, 'overview took ' + elapsed + ' ms');
});
