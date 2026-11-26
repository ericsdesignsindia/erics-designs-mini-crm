'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createStatementPdf } = require('../statement-pdf.js');

function stubJsPdf(record) {
  return class StubPdf {
    constructor(opts) { record.opts = opts; record.pages = 1; }
    setFont() {} setFontSize() {} setTextColor() {} setDrawColor() {} setFillColor() {} setLineWidth() {}
    line() {} rect() {}
    addImage(...args) { record.images = (record.images || []).concat([args]); }
    addPage() { record.pages += 1; }
    getNumberOfPages() { return record.pages; }
    setPage() {}
    splitTextToSize(value, width) {
      const words = String(value).split(/\s+/); const lines = []; let cur = '';
      words.forEach(w => { if ((cur + ' ' + w).trim().length * 1.9 > width && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); });
      if (cur) lines.push(cur);
      return lines;
    }
    text(value) { (Array.isArray(value) ? value : [value]).forEach(v => record.texts.push(String(v))); }
    output() { return new Blob(['%PDF-stub']); }
  };
}

const statement = {
  currency: 'INR', opening: 0,
  rows: [
    { date: '2026-10-01', documentId: 'i1', number: 'ED-0080', details: 'Invoice · Brand kit', charged: 20000, paid: 0, kind: 'invoice', balance: 20000, overdue: true, note: 'Marked paid, no payment recorded — check' },
    { date: '2026-10-05', documentId: 'i1', number: 'ED-0080', details: 'Payment · UPI', charged: 0, paid: 5000, kind: 'payment', balance: 15000 }
  ],
  totals: { charged: 20000, paid: 5000, balance: 15000 },
  overdue: { amount: 15000, since: '2026-10-08' }
};
const base = { business: { name: "Eric's Designs", address: 'Dubai', phone: '1', email: 'a@b.c' }, client: { name: 'Daylybody', address: 'Pune' }, today: '2026-11-26' };

test('statement pdf has title, client, invoice number, opening balance and totals', async () => {
  const record = { texts: [] };
  const file = await createStatementPdf(statement, { ...base, jsPDF: stubJsPdf(record), logo: 'data:image/png;base64,AAAA' });
  const all = record.texts.join('\n');
  assert.ok(all.includes('STATEMENT OF ACCOUNT'));
  assert.ok(all.includes('Daylybody'));
  assert.ok(all.includes('ED-0080'));
  assert.ok(all.includes('Opening balance'));
  assert.ok(all.includes('Total'));
  assert.ok(all.includes('INR 15,000.00'));
  assert.ok(all.includes('Overdue'));
  assert.ok(record.images && record.images.length === 1, 'logo drawn');
  assert.match(file.name, /\.pdf$/);
});

test('statement pdf never includes provider names, notes or internal data', async () => {
  const record = { texts: [] };
  const inv = { items: [{ name: 'Site', outsourced: { provider: 'Pixel Studio', cost: 6000 } }] };
  const withExtras = { ...statement, rows: statement.rows.map(r => ({ ...r, invoice: inv, provider: 'Pixel Studio', commission: 1 })) };
  await createStatementPdf(withExtras, { ...base, jsPDF: stubJsPdf(record), invoice: inv });
  const all = record.texts.join('\n');
  assert.ok(!all.includes('Pixel Studio'));
  assert.ok(!/Marked paid/.test(all), 'internal note excluded');
  assert.ok(!/commission/i.test(all));
});

test('statement pdf adds pages for long statements and works without logo', async () => {
  const record = { texts: [] };
  const rows = Array.from({ length: 80 }, (_, i) => ({ date: '2026-10-01', number: 'ED-' + i, details: 'Invoice · x', charged: 100, paid: 0, kind: 'invoice', balance: 100 * (i + 1) }));
  await createStatementPdf({ ...statement, rows }, { ...base, jsPDF: stubJsPdf(record) });
  assert.ok(record.pages > 1);
  assert.ok(!record.images);
});

test('AED statement uses AED label', async () => {
  const record = { texts: [] };
  await createStatementPdf({ ...statement, currency: 'AED' }, { ...base, jsPDF: stubJsPdf(record) });
  assert.ok(record.texts.join('\n').includes('AED 15,000.00'));
});

test('long client name wraps at 90mm and cannot reach the details block', async () => {
  const record = { texts: [] };
  const longName = 'Extraordinarily Long Company Name Holdings International Trading LLC Dubaii';
  assert.equal(longName.length, 75);
  await createStatementPdf(statement, { ...base, client: { name: longName, address: 'Pune' }, jsPDF: stubJsPdf(record) });
  const nameLines = record.texts.filter(t => longName.includes(t) && t.length > 5);
  assert.ok(nameLines.length >= 2, 'name wrapped onto several lines');
  assert.ok(nameLines.every(t => t.length * 1.9 <= 90), 'each line within 90mm');
  assert.equal(nameLines.join(' '), longName);
});

test('overdue line says it is as of the statement date', async () => {
  const record = { texts: [] };
  await createStatementPdf(statement, { ...base, jsPDF: stubJsPdf(record) });
  assert.ok(record.texts.some(t => t.startsWith('Overdue as of 2026-11-26: INR 15,000.00')));
});

test('characters missing from the PDF font are replaced with plain ones', async () => {
  const record = { texts: [] };
  const business = { ...base.business, name: 'Eric’s Designs', footer: 'A • B' };
  await createStatementPdf(statement, { ...base, business, jsPDF: stubJsPdf(record) });
  const all = record.texts.join('\n');
  assert.ok(all.includes('Invoice - Brand kit'));
  assert.ok(all.includes('Payment - UPI'));
  assert.ok(!/[·•‘’–—]/.test(all), 'no unsupported glyphs reach jsPDF');
});
