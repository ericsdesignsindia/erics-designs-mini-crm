'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { zip, documentDocx, statementDocx } = require('../docx-engine.js');

const num = v => Number(v) || 0;
const totalsFn = doc => {
  const subtotal = (doc.items || []).reduce((s, i) => s + num(i.qty) * num(i.rate), 0);
  const discount = subtotal * num(doc.discount) / 100;
  const tax = (subtotal - discount) * num(doc.tax) / 100;
  const total = subtotal - discount + tax;
  const paid = (doc.payments || []).reduce((s, p) => s + num(p.amount), 0);
  return { subtotal, discount, tax, total, paid, balance: total - paid };
};
const profile = { title: 'INVOICE', accentColor: '#be9d4e', tableColor: '#1f2b1b', margin: 18, footerNote: 'Thank you for choosing Eric’s Designs.', footerSubnote: 'We appreciate your business.' };

const business = { name: "Eric's Designs", address: 'Alappuzha, Kerala', phone: '+91 90000 00000', email: 'hello@example.com', account: 'ERIC R', accountNo: '1234567890', ifsc: 'HDFC0000001', bank: 'HDFC Bank', upi: 'eric@upi' };
const record = (over = {}) => ({
  type: 'Invoice', number: 'ED-0080', status: 'Sent', currency: 'INR', date: '2026-11-01', due: '2026-11-15',
  project: 'Brand refresh', client: { name: 'Daylybody', contact: 'Asha', address: 'Kochi', phone: '98765' },
  items: [{ name: 'Logo design', description: 'Three concepts', qty: 2, rate: 7500 }],
  tax: 18, discount: 0, terms: 'Pay within 14 days.\nNo refunds.', payments: [{ id: 'p1', date: '2026-11-05', amount: 3000, reference: 'UPI-77' }],
  business, ...over
});

// ---- helpers: stored-zip reader and a tiny XML well-formedness check ----
function readZip(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i -= 1) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  assert.ok(eocd >= 0, 'end of central directory present');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const parts = {};
  for (let n = 0; n < count; n += 1) {
    assert.equal(view.getUint32(p, true), 0x02014b50);
    const size = view.getUint32(p + 20, true), nameLen = view.getUint16(p + 28, true), extra = view.getUint16(p + 30, true), comment = view.getUint16(p + 32, true), off = view.getUint32(p + 42, true);
    const name = Buffer.from(buf.subarray(p + 46, p + 46 + nameLen)).toString('utf8');
    const lh = off + 30 + view.getUint16(off + 26, true) + view.getUint16(off + 28, true);
    parts[name] = Buffer.from(buf.subarray(lh, lh + size));
    p += 46 + nameLen + extra + comment;
  }
  return parts;
}
const xmlParts = parts => Object.keys(parts).filter(n => /\.(xml|rels)$/.test(n));
const allText = parts => xmlParts(parts).map(n => parts[n].toString('utf8')).join('\n');

function assertWellFormed(name, xml) {
  assert.ok(xml.startsWith('<?xml'), name + ' has XML declaration');
  const stack = [];
  const re = /<[^>]*>|[^<]+/g;
  let m;
  while ((m = re.exec(xml))) {
    const tok = m[0];
    if (tok[0] !== '<') {
      assert.ok(!/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(tok), name + ': stray & in text: ' + tok.slice(0, 40));
      assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(tok), name + ': control char');
      continue;
    }
    if (tok.startsWith('<?') || tok.startsWith('<!')) continue;
    if (tok.startsWith('</')) {
      const want = stack.pop();
      assert.equal(tok.slice(2, -1).trim(), want, name + ': mismatched close ' + tok);
    } else if (!tok.endsWith('/>')) {
      stack.push(/^<([^\s>/]+)/.exec(tok)[1]);
    }
  }
  assert.equal(stack.length, 0, name + ': unclosed tags ' + stack.join(','));
}

const unzipVersion = spawnSync('unzip', ['-v'], { encoding: 'utf8' });
const hasUnzip = !unzipVersion.error;
function unzipTest(bytes, label) {
  if (!hasUnzip) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docx-test-'));
  try {
    const file = path.join(dir, label + '.zip');
    fs.writeFileSync(file, bytes);
    const r = spawnSync('unzip', ['-t', file], { encoding: 'utf8' });
    assert.equal(r.status, 0, 'unzip -t failed: ' + r.stdout + r.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('zip is readable', t => {
  const bytes = zip([{ name: 'a.txt', data: 'hello' }, { name: 'dir/b.bin', data: new Uint8Array([1, 2, 3, 250]) }]);
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b); assert.equal(bytes[2], 3); assert.equal(bytes[3], 4);
  const n = bytes.length;
  assert.equal(Buffer.from(bytes.subarray(n - 22, n - 18)).toString('hex'), '504b0506');
  const parts = readZip(bytes);
  assert.equal(parts['a.txt'].toString(), 'hello');
  assert.deepEqual([...parts['dir/b.bin']], [1, 2, 3, 250]);
  if (!hasUnzip) { t.diagnostic('unzip not available: external zip test skipped'); return; }
  unzipTest(bytes, 'zip');
});

test('invoice docx has values', () => {
  const bytes = documentDocx(record(), 'Invoice', { totalsFn, profile });
  unzipTest(bytes, 'invoice');
  const parts = readZip(bytes);
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels']) assert.ok(parts[name], name);
  const xml = parts['word/document.xml'].toString('utf8');
  assert.ok(xml.includes('ED-0080'));
  assert.ok(xml.includes('Daylybody'));
  assert.ok(xml.includes('Logo design'));
  assert.ok(xml.includes('Three concepts'));
  assert.ok(xml.includes('BILL TO') && xml.includes('SERVICES PROVIDED') && xml.includes('Issue date') && xml.includes('Due date'));
  assert.ok(xml.includes('<w:tbl>'), 'real table');
  assert.ok(xml.includes('w:w="11906"') && xml.includes('w:h="16838"'), 'A4');
  // 15000 + 18% = 17700; paid 3000; balance 14700
  assert.ok(xml.includes('INR 17,700.00'), 'total');
  assert.ok(xml.includes('INR 3,000.00') && xml.includes('INR 14,700.00'));
  assert.ok(xml.includes('BALANCE DUE'));
  assert.ok(xml.includes('NOTES &amp; PAYMENT TERMS') && xml.includes('Pay within 14 days.'));
  assert.ok(xml.includes('PAYMENT DETAILS') && xml.includes('1234567890') && xml.includes('eric@upi'));
  assert.ok(!xml.includes('Account holder: undefined'));
  for (const n of xmlParts(parts)) assertWellFormed(n, parts[n].toString('utf8'));
});

test('quotation, proforma and receipt labels', () => {
  const q = readZip(documentDocx(record({ type: 'Quotation' }), 'Quotation', { totalsFn, profile: { ...profile, title: 'QUOTATION' } }));
  const qx = q['word/document.xml'].toString('utf8');
  assert.ok(qx.includes('PREPARED FOR') && qx.includes('SERVICES QUOTED') && qx.includes('Valid until') && qx.includes('QUOTATION'));
  assert.ok(!qx.includes('BALANCE DUE'));
  const p = readZip(documentDocx(record({ type: 'Proforma' }), 'Proforma', { totalsFn, profile: { ...profile, title: 'PROFORMA INVOICE' } }));
  const px = p['word/document.xml'].toString('utf8');
  assert.ok(px.includes('CUSTOMER') && px.includes('SERVICES TO BE PROVIDED') && px.includes('NOT A FINAL TAX INVOICE') && px.includes('PROFORMA TERMS'));
  const r = readZip(documentDocx(record(), 'Receipt', { totalsFn, profile: { ...profile, title: 'PAYMENT RECEIPT' } }));
  const rx = r['word/document.xml'].toString('utf8');
  assert.ok(rx.includes('PAYMENT RECEIPT') && rx.includes('RECEIVED FROM') && rx.includes('PAYMENTS RECEIVED') && rx.includes('UPI-77') && rx.includes('ED-0080 RECEIPT'));
  assert.ok(rx.includes('PAYMENT RECEIVED') && rx.includes('INR 3,000.00'));
  assert.ok(!rx.includes('Logo design'), 'receipt lists payments, not services');
  const v = readZip(documentDocx(record({ receiptKind: 'Payment voucher', payments: [{ date: '2026-11-05', amount: 500, info: 'Printing', method: 'Cash' }] }), 'Receipt', { totalsFn, profile }));
  const vx = v['word/document.xml'].toString('utf8');
  assert.ok(vx.includes('PAYMENT VOUCHER') && vx.includes('PAID TO') && vx.includes('PAYMENTS MADE') && vx.includes('Printing'));
});

test('escapes xml', () => {
  const name = 'A & B <Co> "x" \u{1F600}';
  const bytes = documentDocx(record({ client: { name, contact: 'Bell\u0007 char', address: "O'Neil & Sons" }, items: [{ name: 'R&D <b>bold</b>', description: 'line1\nline2', qty: 1, rate: 100 }] }), 'Invoice', { totalsFn, profile });
  unzipTest(bytes, 'escapes');
  const parts = readZip(bytes);
  const xml = parts['word/document.xml'].toString('utf8');
  assert.ok(xml.includes('A &amp; B &lt;Co&gt;'));
  assert.ok(xml.includes('R&amp;D &lt;b&gt;bold&lt;/b&gt;'));
  assert.ok(xml.includes('\u{1F600}'));
  assert.ok(!xml.includes('\u0007'));
  assert.ok(!xml.includes('<b>bold'));
  for (const n of xmlParts(parts)) assertWellFormed(n, parts[n].toString('utf8'));
});

test('no internal data', () => {
  const rec = record({
    items: [{ name: 'Brochure', description: 'Print ready', qty: 1, rate: 9999, outsourced: { provider: 'Pixel Studio', cost: 4321.5, note: 'secret margin' }, commission: 777 }],
    internalNote: 'owner only text', staff: 'Staff Person'
  });
  const parts = readZip(documentDocx(rec, 'Invoice', { totalsFn, profile }));
  const all = allText(parts);
  assert.ok(all.includes('Brochure'));
  assert.ok(!all.includes('Pixel Studio'));
  assert.ok(!all.includes('4321'));
  assert.ok(!all.includes('secret margin') && !all.includes('owner only text') && !all.includes('Staff Person'));
});

const statement = (over = {}) => ({
  currency: 'INR', opening: 2500,
  rows: [
    { date: '2026-11-01', documentId: 'i1', number: 'ED-0080', details: 'Invoice · Logo', charged: 12000, paid: 0, kind: 'invoice', balance: 14500, overdue: true, note: 'Marked paid, no payment recorded — check' },
    { date: '2026-11-05', documentId: 'i1', number: 'ED-0080', details: 'Payment · UPI', charged: 0, paid: 5000, kind: 'payment', balance: 9500 }
  ],
  totals: { charged: 12000, paid: 5000, balance: 9500 }, overdue: { amount: 9500, since: '2026-11-15' }, ...over
});

test('statement docx', () => {
  const bytes = statementDocx(statement(), { business, client: { name: 'Daylybody', contact: 'Asha' }, today: '2026-11-26', from: '2026-11-01', to: '2026-11-26' });
  unzipTest(bytes, 'statement');
  const parts = readZip(bytes);
  const xml = parts['word/document.xml'].toString('utf8');
  assert.ok(xml.includes('STATEMENT OF ACCOUNT') && xml.includes('STATEMENT FOR') && xml.includes('Daylybody'));
  assert.ok(xml.includes('Opening balance') && xml.includes('INR 2,500.00'));
  assert.ok(xml.includes('ED-0080') && xml.includes('INR 12,000.00') && xml.includes('INR 5,000.00') && xml.includes('INR 9,500.00'));
  assert.ok(xml.includes('(overdue)') && xml.includes('Overdue: INR 9,500.00') && xml.includes('2026-11-15'));
  assert.ok(xml.includes('Total charged') && xml.includes('Total balance due'));
  assert.ok(xml.includes('2026-11-01 to 2026-11-26'));
  assert.ok(!xml.includes('Marked paid'), 'row.note is internal');
  assert.ok(xml.indexOf('Opening balance') < xml.indexOf('ED-0080'));
  for (const n of xmlParts(parts)) assertWellFormed(n, parts[n].toString('utf8'));
  const empty = readZip(statementDocx(statement({ rows: [], overdue: { amount: 0, since: '' } }), { business, client: { name: 'X' } }))['word/document.xml'].toString('utf8');
  assert.ok(empty.includes('No transactions in this period.') && !empty.includes('Overdue:'));
});

test('AED labels', () => {
  const rec = record({ currency: 'AED' });
  const xml = readZip(documentDocx(rec, 'Invoice', { totalsFn, profile }))['word/document.xml'].toString('utf8');
  assert.ok(xml.includes('AED 17,700.00'));
  assert.ok(!xml.includes('INR '));
  const sx = readZip(statementDocx(statement({ currency: 'AED' }), { business, client: { name: 'X' } }))['word/document.xml'].toString('utf8');
  assert.ok(sx.includes('AED 2,500.00') && !sx.includes('INR '));
});

test('logo is embedded as inline picture', () => {
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  const logo = { bytes: png, type: 'png', widthPx: 400, heightPx: 120 };
  for (const bytes of [documentDocx(record(), 'Invoice', { totalsFn, profile, logo }), statementDocx(statement(), { business, client: { name: 'X' }, logo })]) {
    unzipTest(bytes, 'logo');
    const parts = readZip(bytes);
    assert.deepEqual([...parts['word/media/logo.png']], [...png]);
    assert.ok(parts['word/document.xml'].toString('utf8').includes('<w:drawing>'));
    assert.ok(parts['word/_rels/document.xml.rels'].toString('utf8').includes('media/logo.png'));
    assert.ok(parts['[Content_Types].xml'].toString('utf8').includes('Extension="png"'));
    for (const n of xmlParts(parts)) assertWellFormed(n, parts[n].toString('utf8'));
  }
  const none = readZip(documentDocx(record(), 'Invoice', { totalsFn, profile }));
  assert.ok(!Object.keys(none).some(n => n.startsWith('word/media/')));
  assert.ok(!none['word/document.xml'].toString('utf8').includes('<w:drawing>'));
});
