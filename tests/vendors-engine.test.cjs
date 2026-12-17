'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../vendors-engine.js');

const json = v => JSON.parse(JSON.stringify(v));
const state = () => ({
  documents: [
    { id: 'q20', type: 'Quotation', number: 'ED-Q-0020', status: 'Sent', date: '2026-12-10', currency: 'INR', client: { name: 'Mistic Dubai' },
      items: [{ name: 'Logo', qty: 1, rate: 24000, outsourced: { provider: 'Sanya / Gudhal Design Studio', cost: 23000 } },
        { name: 'Web', qty: 1, rate: 42000, outsourced: { provider: 'Eric Rodgers', cost: 0 } }] },
    { id: 'x', type: 'Invoice', number: 'ED-0001', status: 'Cancelled', currency: 'INR', client: { name: 'Gone' },
      items: [{ name: 'Logo', qty: 1, rate: 1, outsourced: { provider: 'Sanya / Gudhal Design Studio', cost: 1 } }] }
  ],
  vendorBills: [
    { id: 'b1', vendor: 'Sanya / Gudhal Design Studio', providerKey: 'sanya-gudhal-design-studio', category: 'Outsourced services', amount: 6900, currency: 'INR', status: 'Paid', paidDate: '2026-12-16', sourceInvoiceNumber: 'ED-P-0014' },
    { id: 'b2', vendor: 'Sanya / Gudhal Design Studio', providerKey: 'sanya-gudhal-design-studio', category: 'Outsourced services', amount: 16100, currency: 'INR', status: 'Pending', due: '2027-01-05' },
    { id: 'b3', vendor: 'Claude Anthropic', category: 'Software & subscriptions', amount: 2399, currency: 'INR', status: 'Paid', paidDate: '2026-12-11' },
    { id: 'b4', vendor: 'GoDaddy', category: 'Hosting & domains', amount: 50, currency: 'AED', status: 'Pending', due: '2026-12-30' },
    { id: 'rc', vendor: 'Sanya Sheikh', category: 'Referral commission', amount: 500, currency: 'INR', status: 'Pending' }
  ],
  recurringExpenses: [{ id: 's1', vendor: 'Claude Anthropic', name: 'Claude', amount: 2399, currency: 'INR' }],
  providerTerms: [{ key: 'sanya-gudhal-design-studio', advancePercent: 30 }],
  vendors: []
});

test('the directory lists every vendor in the data, typed, with per-currency totals; partners are left out', () => {
  const list = engine.directory(state());
  assert.deepEqual(list.map(v => [v.name, v.type, v.saved]), [
    ['Claude Anthropic', 'Subscription', false],
    ['Eric Rodgers', 'Service provider', false],
    ['GoDaddy', 'Supplier', false],
    ['Sanya / Gudhal Design Studio', 'Service provider', false]
  ]);
  const gudhal = list.find(v => v.key === 'sanya-gudhal-design-studio');
  assert.equal(gudhal.advancePercent, 30);
  assert.deepEqual(json(gudhal.totals), [{ currency: 'INR', owed: 23000, paid: 6900, due: 16100 }]);
  assert.deepEqual(json(list.find(v => v.name === 'GoDaddy').totals), [{ currency: 'AED', owed: 50, paid: 0, due: 50 }]);
  assert.equal(gudhal.jobCount, 1); // the cancelled invoice is not a job
  assert.equal(gudhal.billCount, 2);
});

test('a saved record adds details, keeps its type and survives a rename', () => {
  const s = state();
  s.vendors = [{ id: 'v1', name: 'Gudhal Studio', keys: ['sanya-gudhal-design-studio', 'gudhal-studio'], type: 'Service provider', phone: '+91 1' }];
  const list = engine.directory(s);
  const gudhal = list.find(v => v.id === 'v1');
  assert.equal(gudhal.name, 'Gudhal Studio');
  assert.equal(gudhal.saved, true);
  assert.equal(gudhal.phone, '+91 1');
  assert.equal(gudhal.billCount, 2);
  assert.equal(gudhal.advancePercent, 30);
  assert.equal(list.filter(v => /gudhal/i.test(v.name)).length, 1, 'old name not listed twice');
});

test('vendor detail lists jobs and open and paid bills', () => {
  const d = engine.detail(state(), 'sanya-gudhal-design-studio');
  assert.deepEqual(json(d.jobs), [{ id: 'q20', number: 'ED-Q-0020', type: 'Quotation', client: 'Mistic Dubai', date: '2026-12-10', currency: 'INR', cost: 23000, services: ['Logo'] }]);
  assert.deepEqual(d.openBills.map(b => b.id), ['b2']);
  assert.deepEqual(d.paidBills.map(b => b.id), ['b1']);
  assert.equal(engine.detail(state(), 'nobody'), null);
});

test('a vendor can be deleted only when it has no bills or jobs', () => {
  const s = state();
  s.vendors = [{ id: 'v9', name: 'New Printer', keys: ['new-printer'], type: 'Supplier' }];
  const list = engine.directory(s);
  assert.equal(list.find(v => v.id === 'v9').canDelete, true);
  assert.equal(list.find(v => v.name === 'GoDaddy').canDelete, false);
});

test('names for suggestions are unique and sorted', () => {
  assert.deepEqual(engine.names(state()), ['Claude Anthropic', 'Eric Rodgers', 'GoDaddy', 'Sanya / Gudhal Design Studio']);
});

test('keysAfterRename keeps the old keys and adds the new one', () => {
  assert.deepEqual(engine.keysAfterRename(['gudhal'], 'Gudhal Studio'), ['gudhal', 'gudhal-studio']);
  assert.deepEqual(engine.keysAfterRename(['gudhal'], 'GUDHAL'), ['gudhal']);
  assert.deepEqual(engine.keysAfterRename([], 'Acme Prints'), ['acme-prints']);
});
