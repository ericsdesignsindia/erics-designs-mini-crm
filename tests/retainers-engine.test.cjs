'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const r = require('../retainers-engine.js');

const base = extra => ({
  id: 'r1', clientId: 'c1', title: 'SEO', status: 'active', startDate: '2026-12-01', months: 3, dueDays: 7, tax: 18,
  currency: 'INR', items: [{ name: 'SEO', amount: 15000 }, { name: 'Social media', amount: 10000 }], generated: {}, ...extra
});

test('periods bill in advance, on the same day each month', () => {
  const ret = base();
  assert.deepEqual(r.period(ret, 0), { index: 0, key: '2026-12', date: '2026-12-01', periodStart: '2026-12-01', periodEnd: '2026-12-31', label: 'December 2026' });
  assert.equal(r.period(ret, 1).date, '2027-01-01');
  assert.equal(r.period(ret, 1).label, 'January 2027');
});

test('the 31st becomes the last day of shorter months', () => {
  const ret = base({ startDate: '2027-01-31' });
  assert.equal(r.period(ret, 1).date, '2027-02-28');
  assert.equal(r.period(ret, 2).date, '2027-03-31');
  assert.equal(r.period(ret, 0).periodEnd, '2027-02-27');
});

test('only months whose date has arrived and that have no invoice are due', () => {
  const ret = base({ startDate: '2026-10-15', months: null });
  assert.deepEqual(r.duePeriods(ret, '2026-12-02', new Set()).map(p => p.key), ['2026-10', '2026-11']);
  ret.generated = { '2026-10': 'x' };
  assert.deepEqual(r.duePeriods(ret, '2026-12-02', new Set()).map(p => p.key), ['2026-11']);
  assert.deepEqual(r.duePeriods(ret, '2026-12-02', new Set(['ret-r1-2026-11'])), [], 'an invoice made on another device counts');
});

test('a fixed duration stops after the last month; paused or stopped retainers bill nothing more', () => {
  const ret = base({ startDate: '2026-08-01', months: 3 });
  assert.deepEqual(r.duePeriods(ret, '2026-12-02', new Set()).map(p => p.key), ['2026-08', '2026-09', '2026-10']);
  assert.deepEqual(r.duePeriods({ ...ret, status: 'paused' }, '2026-12-02', new Set()), []);
  assert.deepEqual(r.duePeriods(base({ startDate: '2026-08-01', months: null, stoppedOn: '2026-09-10' }), '2026-12-02', new Set()).map(p => p.key), ['2026-08', '2026-09']);
});

test('progress shows billed, remaining, next and end', () => {
  const ret = base({ generated: { '2026-12': 'x' } });
  const p = r.progress(ret, '2026-12-02');
  assert.equal(p.billed, 1);
  assert.equal(p.remaining, 2);
  assert.equal(p.next.date, '2027-01-01');
  assert.equal(p.endDate, '2027-02-28');
  assert.equal(r.progress(base({ months: null }), '2026-12-02').total, null);
});

test('builds a final invoice with all lines, period text, tax and due date', () => {
  const ret = base();
  const inv = r.buildInvoice(ret, r.period(ret, 0), { number: 'ED-0090', client: { id: 'c1', name: 'Glow & Fly', phone: '1' }, settings: { name: "Eric's Designs", invoiceTerms: 'Pay in 7 days' }, nowIso: 'x' });
  assert.equal(inv.id, 'ret-r1-2026-12');
  assert.equal(inv.status, 'Sent');
  assert.equal(inv.number, 'ED-0090');
  assert.equal(inv.due, '2026-12-08');
  assert.equal(inv.project, 'SEO · Retainer for December 2026');
  assert.equal(inv.items.length, 2);
  assert.match(inv.items[0].description, /Monthly retainer · 1 Dec 2026 to 31 Dec 2026/);
  assert.equal(inv.tax, 18);
  assert.equal(inv.client.id, 'c1');
  assert.equal(inv.retainerId, 'r1');
});

test('validation catches missing pieces', () => {
  assert.equal(r.validate(base()), null);
  assert.match(r.validate(base({ clientId: '' })), /client/);
  assert.match(r.validate(base({ items: [{ name: '', amount: 0 }] })), /service/);
  assert.match(r.validate(base({ months: 0 })), /Duration/);
  assert.equal(r.validate(base({ months: '' })), null);
  assert.equal(r.monthlyTotal(base()), 25000);
});

test('months skipped while paused use up the duration but are not counted as billed', () => {
  const ret = base({ months: 3, generated: { '2026-12': 'inv', '2027-01': 'skipped' } });
  const p = r.progress(ret, '2027-02-02');
  assert.equal(p.billed, 1);
  assert.equal(p.remaining, 1);
  assert.deepEqual(r.duePeriods(ret, '2027-02-02', new Set()).map(x => x.key), ['2027-02']);
});
