'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const xlsx = require('../xlsx-engine.js');
const { zip } = require('../docx-engine.js');

function unzipText(bytes, part) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xlsx-'));
  const file = path.join(dir, 'book.xlsx');
  fs.writeFileSync(file, Buffer.from(bytes));
  try {
    execFileSync('unzip', ['-t', file], { stdio: 'pipe' });
    return execFileSync('unzip', ['-p', file, part], { encoding: 'utf8' });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

const overview = {
  rows: [{ name: 'Glow & Fly <Salon>', currency: 'INR', invoiced: 50274.22, paid: 44274.22, adjusted: 0, outstanding: 6000, overdue: 6000, oldestOverdueDays: 12, lastPayment: '2026-11-13', aging: { current: 0, d1_30: 6000, d31_60: 0, d61_90: 0, d90_plus: 0 } }],
  totals: { INR: { invoiced: 50274.22, paid: 44274.22, adjusted: 0, outstanding: 6000, overdue: 6000, aging: { current: 0, d1_30: 6000, d31_60: 0, d61_90: 0, d90_plus: 0 } } }
};

test('column names run A..Z, AA..', () => {
  assert.equal(xlsx.columnName(0), 'A');
  assert.equal(xlsx.columnName(25), 'Z');
  assert.equal(xlsx.columnName(26), 'AA');
  assert.equal(xlsx.columnName(27), 'AB');
});

test('overview workbook is a valid zip with real numbers and escaped text', (t) => {
  const bytes = xlsx.workbook([xlsx.overviewSheet(overview, '2026-11-28')], zip);
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');
  const sheet = unzipText(bytes, 'xl/worksheets/sheet1.xml');
  if (sheet === null) return t.skip('unzip not installed');
  assert.ok(sheet.includes('Glow &amp; Fly &lt;Salon&gt;'));
  assert.ok(sheet.includes('<v>50274.22</v>'), 'amounts are numbers, not text');
  assert.ok(sheet.includes('state="frozen"'));
  const book = unzipText(bytes, 'xl/workbook.xml');
  assert.ok(book.includes('name="Ledger overview"'));
});

test('statement sheet keeps credit as a negative number with a Cr marker', (t) => {
  const st = { currency: 'INR', opening: 0, rows: [
    { date: '2026-10-30', number: 'ED-0085', details: 'Advance for ED-0085 · UPI', charged: 0, paid: 26500, balance: -26500 },
    { date: '2026-11-17', number: 'ED-0085', details: 'Invoice · Website', charged: 53000, paid: 0, balance: 26500, daysOverdue: 5 },
    { date: '2026-11-20', number: 'ED-0085', details: 'TDS deducted', charged: 0, paid: 0, adjusted: 1000, balance: 25500 }
  ], totals: { charged: 53000, paid: 26500, adjusted: 1000, balance: 25500 }, overdue: { amount: 25500, since: '2026-11-23', days: 5 } };
  const bytes = xlsx.workbook([xlsx.statementSheet(st, { clientName: 'SFR', today: '2026-11-28' })], zip);
  const sheet = unzipText(bytes, 'xl/worksheets/sheet1.xml');
  if (sheet === null) return t.skip('unzip not installed');
  assert.ok(sheet.includes('<v>-26500</v>'));
  assert.ok(sheet.includes('>Cr<'));
  assert.ok(sheet.includes('TDS &amp; adjustments'));
  assert.ok(sheet.includes('<v>1000</v>'));
});

test('control characters never reach the file', (t) => {
  const bad = { rows: [{ ...overview.rows[0], name: 'A\u0007B' }], totals: {} };
  const sheet = unzipText(xlsx.workbook([xlsx.overviewSheet(bad, '')], zip), 'xl/worksheets/sheet1.xml');
  if (sheet === null) return t.skip('unzip not installed');
  assert.ok(sheet.includes('>AB<'));
});
