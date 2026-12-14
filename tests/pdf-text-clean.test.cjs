const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global; global.self = global; global.navigator = global.navigator || {};
const { jsPDF } = require('../assets/jspdf.umd.min.js');
const { clean } = require('../pdf-engine.js');

// jsPDF's built-in fonts only know WinAnsi. One unknown character makes it write the whole
// line as 2-byte text, which shows as "%Ï" and spaced-out letters.
function written(s) {
  const pdf = new jsPDF({ compress: false });
  pdf.text(clean(s), 10, 10);
  return pdf.output().match(/BT[\s\S]*?ET/g).pop();
}

test('bullet shapes become the WinAnsi bullet', () => {
  assert.equal(clean('● Bottle'), '• Bottle');
  assert.equal(clean('▪ a ◦ b ■ c ‣ d ⁃ e ∙ f ○ g ◆ h ➤ i'), '• a • b • c • d • e • f • g • h • i');
});

test('arrows and ticks get plain stand-ins', () => {
  assert.equal(clean('A → B ✓ ✔'), 'A -> B v v');
});

test('characters the font cannot show are dropped, not garbling the line', () => {
  assert.equal(clean('Logo 🎨 design'), 'Logo  design');
  assert.equal(clean('é ñ ü “q” … £ € •'), 'é ñ ü “q” … £ € •');
});

test('a ● description writes as single-byte text', () => {
  const out = written('● Bottle / container label design');
  assert.ok(!out.includes('\u0000'), out);
  assert.ok(out.includes('Bottle / container label design'));
});

test('a full quotation with ● lines has no 2-byte text', () => {
  const { buildPdf } = require('../pdf-engine.js');
  function Plain(opts) { return new jsPDF({ ...opts, compress: false }); }
  const doc = { type: 'Quotation', number: 'ED-Q-T', date: '2026-12-14', currency: 'INR', client: { name: 'Mistic Dubai' }, business: {},
    items: [{ name: 'Product Design - 3 Products', description: 'Designing the packaging.\n● Bottle / container label design\n● Front and back label layout', qty: 1, rate: 66000 }] };
  const out = buildPdf(doc, 'Quotation', Plain, null, null).output();
  const texts = out.match(/\((?:\\.|[^\\)])*\) Tj/g) || [];
  assert.ok(texts.some(t => t.includes('Bottle / container label design')), 'line present');
  assert.ok(!texts.some(t => t.includes('\u0000')), 'no 2-byte text');
});
