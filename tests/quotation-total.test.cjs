'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
global.window = global; global.self = global;
const { jsPDF } = require('../assets/jspdf.umd.min.js');
const { summary } = require('../quotation-total.js');
const { buildPdf } = require('../pdf-engine.js');
const docx = require('../docx-engine.js');

const quote = (over = {}) => ({
  type: 'Quotation', number: 'ED-Q-T', date: '2026-12-22', due: '2027-01-21', currency: 'INR', rateCard: true, discount: 0, tax: 0,
  client: { name: 'Alpha' }, business: {}, terms: '', payments: [],
  items: [{ name: 'UI', description: '', qty: 1, rate: 17000 }, { name: 'SEO', description: '', qty: 1, rate: 12000 }], ...over
});
const pdfText = doc => {
  function Plain(o) { return new jsPDF({ ...o, compress: false }); }
  return (buildPdf(doc, doc.type, Plain, null, null).output().match(/\((?:\\.|[^\\)])*\) Tj/g) || []).join('\n').replace(/\\([()])/g, '$1');
};
const docxText = doc => {
  const buf = Buffer.from(docx.documentDocx(doc, doc.type, { totalsFn: () => ({}), profile: {} }));
  // Read word/document.xml through the zip central directory.
  let eocd = buf.length - 22; while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  let at = buf.readUInt32LE(eocd + 16);
  for (let n = buf.readUInt16LE(eocd + 10); n > 0; n--) {
    const nl = buf.readUInt16LE(at + 28), name = buf.toString('utf8', at + 46, at + 46 + nl);
    if (name === 'word/document.xml') {
      const lo = buf.readUInt32LE(at + 42), start = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
      const raw = buf.subarray(start, start + buf.readUInt32LE(at + 20));
      return (buf.readUInt16LE(at + 10) ? zlib.inflateRawSync(raw) : raw).toString('utf8');
    }
    at += 46 + nl + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  throw new Error('no document.xml');
};

test('off by default, only for quotations, and never for a zero total', () => {
  assert.equal(summary(quote()).show, false);
  assert.equal(summary(quote({ showTotal: true })).show, true);
  assert.equal(summary(quote({ showTotal: true, type: 'Invoice' })).show, false);
  assert.equal(summary(quote({ showTotal: true, items: [{ name: 'x', qty: 1, rate: 0, rateText: 'On request' }] })).show, false);
});

test('plain total is one row; discount and tax add their rows', () => {
  assert.deepEqual(summary(quote({ showTotal: true })).rows, [{ label: 'TOTAL', value: 29000, strong: true }]);
  assert.deepEqual(summary(quote({ showTotal: true, discount: 10, tax: 18 })).rows, [
    { label: 'Subtotal', value: 29000 }, { label: 'Discount', value: -2900 },
    { label: 'GST / tax (18%)', value: 4698 }, { label: 'TOTAL', value: 30798, strong: true }]);
});

test('services with no number in Price are named as left out', () => {
  const s = summary(quote({ showTotal: true, items: [{ name: 'UI', qty: 1, rate: 17000 }, { name: 'Ads', qty: 1, rate: 0, rateText: 'On request' }] }));
  assert.deepEqual(s.unpriced, ['Ads']);
  assert.equal(s.rows.at(-1).label, 'TOTAL (priced services only)');
  assert.equal(s.total, 17000);
});

for (const [name, text] of [['PDF', pdfText], ['Word', docxText]]) {
  test(name + ' shows the total only when ticked', () => {
    const off = text(quote()), on = text(quote({ showTotal: true }));
    assert.ok(!off.includes('29,000.00') && !off.includes('TOTAL'));
    assert.ok(on.includes('TOTAL') && on.includes('29,000.00'));
    assert.ok(!on.includes('TOTAL DUE') && !on.includes('PAYMENT DETAILS'));
    assert.ok(on.includes('Tailored services are provided on request'));
  });
}

test('editor gets the tick and a live total; list shows the amount', () => {
  const box = { innerHTML: '' };
  const ctx = {
    draft: quote(), num: v => Number(v) || 0, esc: v => String(v).replace(/</g, '&lt;'), fmt: (d, v) => d.currency + ' ' + v,
    editor: () => '<main><section class="panel summary"><p>x</p></section></main>', refreshItems() {},
    documentHTML: () => '<div class="reference-tailored">T</div>',
    document: { addEventListener(type, fn) { ctx.onInput = fn; }, getElementById: id => (id === 'quotationTotalBox' ? box : null) }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'quotation-total.js'), 'utf8'), ctx);
  assert.match(ctx.editor(), /type="checkbox" onchange="crmQuotationTotal\.toggle/);
  ctx.crmQuotationTotal.toggle(true);
  assert.equal(ctx.draft.showTotal, true);
  assert.match(box.innerHTML, /INR 29000/);
  ctx.draft.items[0].rate = 1000;
  ctx.onInput({ target: { closest: s => s === '.quotation-lineitem' } });
  assert.match(box.innerHTML, /INR 13000/);
  assert.match(ctx.documentHTML(ctx.draft), /TOTAL[\s\S]*INR 13000[\s\S]*reference-tailored/);
  ctx.draft = { ...quote(), type: 'Invoice' };
  assert.ok(!ctx.editor().includes('crmQuotationTotal'));

  const line = fs.readFileSync(path.join(__dirname, '..', 'crm.js'), 'utf8').match(/^function isRateCardQuotation.*$/m)[0];
  const isRateCard = vm.runInNewContext('(' + line + ')');
  assert.equal(isRateCard(quote()), true);
  assert.equal(isRateCard(quote({ showTotal: true })), false);
});
