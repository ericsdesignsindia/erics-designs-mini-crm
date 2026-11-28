'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { checkStaffChange, staffMayWriteResource } = require('../server/staff-policy.js');

const base = () => ({
  settings: { name: "Eric's Designs", gstin: 'X' },
  accounts: [{ id: 'a1', type: 'Income', amount: 100 }],
  employees: [{ id: 'e1', name: 'A' }],
  vendorBills: [],
  documents: [{ id: 'd1', number: 'ED-0001', status: 'Sent' }, { id: 'd2', number: 'ED-0002' }],
  clients: [{ id: 'c1', name: 'One' }, { id: 'c2', name: 'Two' }],
  tasks: [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 't' + n, title: 'T' + n })),
  activity: [{ id: 'x1' }, { id: 'x2' }],
  sequences: { Invoice: 2 }
});

test('daily work is allowed: new invoice, payment, client edit, task done', () => {
  const before = base(), after = base();
  after.documents.push({ id: 'd3', number: 'ED-0003' });
  after.documents[0].payments = [{ id: 'p1', amount: 50 }];
  after.documents[0].status = 'Partially paid';
  after.clients[1].name = 'Two Ltd';
  after.tasks[0].done = true;
  after.sequences.Invoice = 3;
  after.activity = [{ id: 'x2' }, { id: 'x3' }];
  assert.equal(checkStaffChange(before, after), null);
});

test('changing Settings, Accounts or HR is refused', () => {
  let after = base(); after.settings.gstin = 'Y';
  assert.match(checkStaffChange(base(), after), /owner can change Settings/);
  after = base(); after.accounts[0].amount = 999;
  assert.match(checkStaffChange(base(), after), /Accounts/);
  after = base(); after.accounts.push({ id: 'a2', type: 'Owner payout' });
  assert.match(checkStaffChange(base(), after), /Accounts/);
  after = base(); delete after.employees;
  assert.match(checkStaffChange(base(), after), /HR/);
});

test('deleting a document or client is refused', () => {
  let after = base(); after.documents = after.documents.slice(1);
  assert.match(checkStaffChange(base(), after), /delete documents/);
  after = base(); after.clients = [];
  assert.match(checkStaffChange(base(), after), /delete clients/);
});

test('removing many records in one save is refused, a few is fine', () => {
  let after = base(); after.tasks = after.tasks.slice(2);
  assert.equal(checkStaffChange(base(), after), null);
  after = base(); after.tasks = after.tasks.slice(6);
  assert.match(checkStaffChange(base(), after), /at most 5 records/);
});

test('wiping a whole list is refused', () => {
  const after = base(); delete after.tasks;
  assert.match(checkStaffChange(base(), after), /remove the tasks list/);
});

test('key order does not count as a change', () => {
  const before = base(), after = base();
  after.settings = { gstin: 'X', name: "Eric's Designs" };
  assert.equal(checkStaffChange(before, after), null);
});

test('single-record routes follow the same rules', () => {
  assert.equal(staffMayWriteResource('documents', 'PUT'), true);
  assert.equal(staffMayWriteResource('documents', 'DELETE'), false);
  assert.equal(staffMayWriteResource('clients', 'DELETE'), false);
  assert.equal(staffMayWriteResource('tasks', 'DELETE'), true);
  assert.equal(staffMayWriteResource('accounts', 'POST'), false);
  assert.equal(staffMayWriteResource('settings', 'PUT'), false);
});
