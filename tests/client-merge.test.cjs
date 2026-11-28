'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { mergeClients, likelyDuplicates } = require('../client-merge.js');

const state = () => ({
  clients: [
    { id: 'a', name: 'Rua Fashion', contact: 'Alphina Khan', phone: '+91 92074 43279', email: '', address: 'Kerala, India', notes: 'Imported', value: 10000, created: '2026-09-16' },
    { id: 'b', name: 'RUA Fashions', contact: 'Alphina khan', phone: '', email: 'rua@example.com', address: '', notes: 'Domain client', value: 706, created: '2026-09-28' },
    { id: 'c', name: 'Other' }
  ],
  documents: [
    { id: 'd1', number: 'ED-0011', client: { id: 'a', name: 'Rua Fashion' }, clientId: 'a' },
    { id: 'd2', number: 'ED-0090', client: { id: 'b', name: 'RUA Fashions', address: 'Old address' }, clientId: 'b' },
    { id: 'd3', number: 'ED-0001', client: { name: 'RUA Fashions' } }
  ],
  tasks: [{ id: 't1', clientId: 'b' }, { id: 't2', clientId: 'c' }],
  projects: [{ id: 'p1', clientId: 'b' }],
  contracts: [],
  emailLog: [{ id: 'e1', clientId: 'b' }]
});

test('finds likely duplicates ignoring case, spaces and a trailing s', () => {
  assert.deepEqual(likelyDuplicates(state().clients, 'a').map(c => c.id), ['b']);
  assert.deepEqual(likelyDuplicates(state().clients, 'c'), []);
});

test('moves every link, fills empty details, keeps printed document details, removes the duplicate', () => {
  const s = state();
  const result = mergeClients(s, 'a', 'b');
  assert.deepEqual(result.moved, { documents: 2, tasks: 1, projects: 1, emailLog: 1 });
  assert.deepEqual(s.clients.map(c => c.id), ['a', 'c']);
  const keep = s.clients[0];
  assert.equal(keep.email, 'rua@example.com', 'empty email filled from duplicate');
  assert.equal(keep.phone, '+91 92074 43279', 'existing phone kept');
  assert.equal(keep.value, 10000, 'existing value kept');
  assert.match(keep.notes, /Merged from RUA Fashions: Domain client/);
  assert.equal(keep.created, '2026-09-16');
  const d2 = s.documents.find(d => d.id === 'd2');
  assert.equal(d2.client.id, 'a');
  assert.equal(d2.clientId, 'a');
  assert.equal(d2.client.name, 'RUA Fashions', 'issued document keeps its printed name');
  assert.equal(d2.client.address, 'Old address');
  assert.equal(s.documents.find(d => d.id === 'd3').client.id, 'a', 'name-only document linked');
  assert.equal(s.tasks.find(t => t.id === 't2').clientId, 'c', 'other clients untouched');
});

test('refuses bad input', () => {
  assert.throws(() => mergeClients(state(), 'a', 'a'), /two different/);
  assert.throws(() => mergeClients(state(), 'a', 'zz'), /not found/);
});
