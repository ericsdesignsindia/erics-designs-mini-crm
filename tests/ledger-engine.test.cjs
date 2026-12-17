'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ledger = require('../ledger-engine.js');
const { clientStatement, clientCurrencies, overview } = ledger;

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
  assert.deepEqual(r.totals, { charged: 12000, paid: 5000, adjusted: 0, balance: 7000 });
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
  assert.deepEqual(r.totals, { charged: 3000, paid: 0, adjusted: 0, balance: 10000 });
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
  assert.deepEqual(r.overdue, { amount: 0, since: '', days: 0 });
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
  assert.deepEqual(a, { clientId: 'c1', name: 'Alpha', currency: 'INR', invoiced: 12000, paid: 5000, adjusted: 0, outstanding: 7000, overdue: 7000, oldestOverdueDays: 16, aging: { current: 0, d1_30: 7000, d31_60: 0, d61_90: 0, d90_plus: 0 }, lastPayment: '2026-11-05' });
  const b = o.rows.find(x => x.clientId === 'c2');
  assert.equal(b.currency, 'AED');
  assert.equal(b.outstanding, 600);
  assert.equal(b.overdue, 0);
  assert.equal(b.lastPayment, '2026-11-15');
  assert.deepEqual(o.totals.INR, { invoiced: 12000, paid: 5000, adjusted: 0, outstanding: 7000, overdue: 7000, aging: { current: 0, d1_30: 7000, d31_60: 0, d61_90: 0, d90_plus: 0 } });
  assert.deepEqual(o.totals.AED, { invoiced: 1000, paid: 400, adjusted: 0, outstanding: 600, overdue: 0, aging: { current: 600, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 } });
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
  assert.deepEqual(r.overdue, { amount: 12000, since: '2026-10-01', days: 56 });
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

test('payment dated before its invoice is labelled as an advance', () => {
  const state = { clients: [{ id: 'c1', name: 'Alpha' }], documents: [
    { id: 'i1', type: 'Invoice', number: 'ED-0085', date: '2026-11-11', due: '2026-11-20', client: { id: 'c1' }, items: [], payments: [{ id: 'p1', date: '2026-10-30', amount: 6000, reference: 'UPI' }, { id: 'p2', date: '2026-11-12', amount: 6000 }] }
  ] };
  const totalsFn = () => ({ total: 12000, paid: 12000, balance: 0 });
  const s = ledger.clientStatement(state, 'c1', { currency: 'INR', today: '2026-11-28', totalsFn, statusFn: () => 'Paid' });
  assert.equal(s.rows[0].details, 'Advance for ED-0085 · UPI');
  assert.equal(s.rows[0].balance, -6000);
  assert.equal(s.rows[2].details, 'Payment · Payment');
});

test('TDS, discount and write-off adjustments reduce the balance but not cash paid', () => {
  const state = { clients: [{ id: 'c1', name: 'Alpha' }], documents: [
    { id: 'i1', type: 'Invoice', number: 'ED-0084', date: '2026-11-01', due: '2026-11-10', client: { id: 'c1' }, items: [], project: 'SEO',
      payments: [{ id: 'p1', date: '2026-11-05', amount: 10800 }],
      adjustments: [{ id: 'a1', date: '2026-11-05', type: 'TDS', amount: 1200, note: '10% u/s 194J' }] }
  ] };
  const totalsFn = () => ({ total: 12000, paid: 10800, balance: 0 });
  const s = ledger.clientStatement(state, 'c1', { currency: 'INR', today: '2026-11-28', totalsFn, statusFn: () => 'Paid' });
  const adj = s.rows.find(r => r.kind === 'adjustment');
  assert.equal(adj.details, 'TDS deducted · 10% u/s 194J');
  assert.equal(adj.adjusted, 1200);
  assert.equal(adj.paid, 0);
  assert.deepEqual(s.totals, { charged: 12000, paid: 10800, adjusted: 1200, balance: 0 });
  const o = ledger.overview(state, { today: '2026-11-28', totalsFn, statusFn: () => 'Paid' });
  assert.equal(o.rows[0].paid, 10800);
  assert.equal(o.rows[0].adjusted, 1200);
  assert.equal(o.rows[0].outstanding, 0);
});

test('balance text shows credit as Cr, never a minus sign', () => {
  const m = v => 'INR ' + Number(v).toFixed(2);
  assert.equal(ledger.balanceText(-26500, m), 'INR 26500.00 Cr');
  assert.equal(ledger.balanceText(7000, m), 'INR 7000.00');
  assert.equal(ledger.balanceText(-0.001, m), 'INR 0.00');
});

test('ageing puts each unpaid invoice balance in one bucket by days past due', () => {
  const inv = (id, due, total) => ({ id, type: 'Invoice', number: id, date: '2026-01-01', due, client: { id: 'c1' }, items: [], payments: [], total });
  const state = { clients: [{ id: 'c1', name: 'Alpha' }], documents: [
    inv('A', '2026-12-10', 100), // not yet due
    inv('B', '2026-11-28', 200), // due today: current
    inv('C', '2026-11-27', 300), // 1 day
    inv('D', '2026-10-29', 400), // 30 days
    inv('E', '2026-10-28', 500), // 31 days
    inv('F', '2026-08-30', 600), // 90 days
    inv('G', '2026-08-29', 700)  // 91 days
  ] };
  const totalsFn = d => ({ total: d.total, paid: 0, balance: d.total });
  const o = ledger.overview(state, { today: '2026-11-28', totalsFn, statusFn: () => 'Sent' });
  assert.deepEqual(o.rows[0].aging, { current: 300, d1_30: 700, d31_60: 500, d61_90: 600, d90_plus: 700 });
  assert.equal(o.rows[0].oldestOverdueDays, 91);
  const s = ledger.clientStatement(state, 'c1', { currency: 'INR', today: '2026-11-28', totalsFn, statusFn: () => 'Sent' });
  assert.equal(s.rows.find(r => r.number === 'G').daysOverdue, 91);
  assert.equal(s.overdue.days, 91);
});

test('date presets follow the Indian financial year', () => {
  const p = ledger.presetRange;
  assert.deepEqual(p('this-month', '2026-11-28'), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(p('last-month', '2026-01-15'), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(p('last-month', '2026-03-10'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(p('this-quarter', '2026-11-28'), { from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(p('this-fy', '2026-11-28'), { from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual(p('this-fy', '2026-02-10'), { from: '2025-04-01', to: '2026-03-31' });
  assert.deepEqual(p('last-fy', '2026-11-28'), { from: '2025-04-01', to: '2026-03-31' });
  assert.deepEqual(p('all', '2026-11-28'), { from: '', to: '' });
});

test('a cancelled proforma advance is left out, as in Accounts; one carried into an invoice still counts once', () => {
  const pf = (over = {}) => ({ id: 'pf1', type: 'Proforma', number: 'ED-P-0001', status: 'Cancelled', currency: 'INR', client: { id: 'c1', name: 'Alpha' },
    date: '2026-11-02', items: [{ name: 'Logo', qty: 1, rate: 12000 }], payments: [{ id: 'a1', date: '2026-11-03', amount: 4000 }], ...over });
  const alone = clientStatement(stateOf(inv(), pf()), 'c1', opts());
  assert.equal(alone.totals.paid, 0);
  assert.deepEqual(clientCurrencies(stateOf(pf()), 'c1', { statusFn }), []);
  const carried = clientStatement(stateOf(inv({ payments: [{ id: 'a1', date: '2026-11-03', amount: 4000, sourceProformaId: 'pf1' }] }), pf()), 'c1', opts());
  assert.equal(carried.totals.paid, 4000);
  const live = clientStatement(stateOf(inv(), pf({ status: 'Sent' })), 'c1', opts());
  assert.equal(live.totals.paid, 4000);
});
