'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const m = require('../reminder-messages.js');

const business = { name: "Eric's Designs", phone: '+91 79941 60369', email: 'hello@example.com' };
const inv = extra => ({ number: 'ED-0084', date: '2026-11-17', due: '2026-11-23', total: 24000, paid: 12000, balance: 12000, project: 'SEO', stage: 'stage1', ...extra });

test('first reminder lists amounts, days overdue, total and payment details', () => {
  const r = m.build({ clientName: 'Dayly body Pvt Ltd', contact: 'Rahul', currency: 'INR', invoices: [inv()], today: '2026-12-07', business, channel: 'email' });
  assert.equal(r.tone, 'stage1');
  assert.match(r.text, /^Dear Rahul,/);
  assert.match(r.text, /Invoice ED-0084 · SEO, dated 17 Nov 2026/);
  assert.match(r.text, /Invoice amount ₹24,000\.00 · received ₹12,000\.00 · balance due ₹12,000\.00, was due on 23 Nov 2026 \(14 days overdue\)\./);
  assert.match(r.text, /Amount due: ₹12,000\.00/);
  assert.match(r.text, /IFSC: HDFC0000682/);
  assert.match(r.text, /UPI: ericrodgers555@oksbi/);
  assert.match(r.text, /Eric's Designs\n\+91 79941 60369 \| hello@example.com$/);
  assert.equal(r.subject, 'Payment reminder - ED-0084 - INR 12,000.00');
});

test('several invoices: one message, oldest first, total of all, strongest stage sets the tone', () => {
  const r = m.build({ clientName: 'SFR', currency: 'INR', today: '2026-12-07', business, channel: 'whatsapp', invoices: [
    inv({ number: 'ED-0086', due: '2026-12-01', total: 9145, paid: 0, balance: 9145, stage: 'stage1' }),
    inv({ number: 'ED-0085', due: '2026-11-23', total: 53000, paid: 39750, balance: 13250, stage: 'stage3' })
  ] });
  assert.equal(r.tone, 'stage3');
  assert.ok(r.text.indexOf('ED-0085') < r.text.indexOf('ED-0086'));
  assert.match(r.text, /\*Total amount due: ₹22,395\.00\*/);
  assert.match(r.text, /third reminder/);
  assert.match(r.text, /^Dear SFR,/, 'falls back to the client name');
});

test('before the due date it is a courtesy note, not "outstanding"', () => {
  const r = m.build({ clientName: 'Glow & Fly', currency: 'INR', today: '2026-12-07', business, channel: 'email', invoices: [inv({ due: '2026-12-10', stage: 'stage1' })] });
  assert.equal(r.tone, 'courtesy');
  assert.match(r.text, /is due on 10 Dec 2026/);
  assert.doesNotMatch(r.text, /overdue/);
});

test('final notice wording; TDS adjustment shown; AED has no Indian bank details', () => {
  const r = m.build({ clientName: 'SR Interiors', currency: 'AED', today: '2026-12-07', business, channel: 'email', invoices: [inv({ number: 'ED-0099', total: 500, paid: 0, adjusted: 50, balance: 450, stage: 'final' })] });
  assert.equal(r.tone, 'final');
  assert.match(r.text, /final notice/);
  assert.match(r.text, /adjusted AED 50\.00/);
  assert.match(r.text, /Amount due: AED 450\.00/);
  assert.doesNotMatch(r.text, /IFSC/);
});

test('settings bank details override the defaults; paid invoices produce no message', () => {
  const r = m.build({ clientName: 'X', currency: 'INR', today: '2026-12-07', business: { ...business, upi: 'new@upi' }, invoices: [inv()] });
  assert.match(r.text, /UPI: new@upi/);
  assert.equal(m.build({ clientName: 'X', currency: 'INR', today: '2026-12-07', business, invoices: [inv({ balance: 0 })] }), null);
});
