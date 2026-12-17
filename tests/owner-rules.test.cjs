'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../owner-rules.js');

const state = {
  employees: [
    { id: 'e1', name: 'Eric Rodgers', role: 'Creative Director' },
    { id: 'e2', name: 'T. Alphonso', role: 'Co-founder' },
    { id: 'e3', name: 'Anubhav Maurya', role: 'Designer' },
    { id: 'e4', name: 'Sam', role: 'Designer', owner: true }
  ],
  vendorBills: [
    { id: 'b1', vendor: 'Eric Rodgers', category: 'Outsourced services' },
    { id: 'b2', vendor: 'Erics Print Shop', category: 'Printing' },
    { id: 'b3', vendor: 'Sanya / Gudhal Design Studio', category: 'Outsourced services' }
  ]
};
const is = entry => rules.isOwnerPayment(entry, state);

test('owners: by owner flag, owner-type role, or the owner names', () => {
  assert.deepEqual(rules.ownerPeople(state).map(p => p.id), ['e1', 'e2', 'e4']);
});

test('payroll to an owner is an owner payout; to staff it is not', () => {
  assert.equal(is({ type: 'Expense', category: 'Payroll', employeeId: 'e1' }), true);
  assert.equal(is({ type: 'Expense', category: 'Payroll', employeeId: 'e2' }), true, 'found by role, whatever the spelling');
  assert.equal(is({ type: 'Expense', category: 'Payroll', employeeId: 'e3' }), false);
});

test('the Owner distribution category or an explicit flag is always an owner payout', () => {
  assert.equal(is({ type: 'Expense', category: 'Owner distribution', note: 'Anything' }), true);
  assert.equal(is({ type: 'Expense', category: 'Office', ownerPayment: true }), true);
});

test('a vendor bill paid to an owner is an owner payout; a vendor whose name only starts like an owner is not', () => {
  assert.equal(is({ type: 'Expense', category: 'Outsourced services', vendorBillId: 'b1', note: 'Vendor bill · Eric Rodgers' }), true);
  assert.equal(is({ type: 'Expense', category: 'Printing', vendorBillId: 'b2', note: 'Vendor bill · Erics Print Shop' }), false);
  assert.equal(is({ type: 'Expense', category: 'Outsourced services', vendorBillId: 'b3' }), false);
});

test('older manual notes keep working', () => {
  assert.equal(is({ type: 'Expense', category: 'Payroll', note: 'Employee payment · Tanishka · Bonus' }), true);
  assert.equal(is({ type: 'Expense', category: 'Office', note: 'Rent' }), false);
});

test('isOwnerVendorName matches an owner person exactly, ignoring case and spaces', () => {
  assert.equal(rules.isOwnerVendorName(state, ' eric  rodgers '), true);
  assert.equal(rules.isOwnerVendorName(state, 'Erics Print Shop'), false);
});
