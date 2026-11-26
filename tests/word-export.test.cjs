'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const totals = doc => {
  const total = round2((doc.items || []).reduce((s, i) => s + Number(i.qty ?? 1) * Number(i.rate || 0), 0));
  const paid = (doc.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  return { total, paid, balance: total - paid };
};

// Minimal DOM: just enough for button scanning (querySelectorAll, after, siblings, attributes).
class FakeEl {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.children = []; this.parent = null; this.id = ''; this.textContent = ''; this.style = {}; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  get classList() { const names = (this.attrs.class || '').split(/\s+/); return { contains: n => names.includes(n) }; }
  append(child) { child.parent = this; this.children.push(child); return child; }
  appendChild(child) { return this.append(child); }
  get nextElementSibling() { if (!this.parent) return null; const i = this.parent.children.indexOf(this); return this.parent.children[i + 1] || null; }
  after(node) { const i = this.parent.children.indexOf(this); node.parent = this.parent; this.parent.children.splice(i + 1, 0, node); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  closest() { return null; }
  click() { this.clicked = true; }
  querySelectorAll(sel) {
    const out = [];
    const walk = node => node.children.forEach(c => { if (c.tag === sel) out.push(c); walk(c); });
    walk(this);
    return out;
  }
}
function button(onclick, extra = {}) {
  const b = new FakeEl('button');
  if (onclick) b.setAttribute('onclick', onclick);
  Object.entries(extra).forEach(([k, v]) => b.setAttribute(k, v));
  return b;
}

function setup(over = {}) {
  const observers = [], toasts = [], saved = [], blobs = [], urls = [];
  const body = new FakeEl('body');
  const doc = {
    body,
    createElement: tag => {
      const el = new FakeEl(tag);
      if (tag === 'a') el.click = function () { saved.push({ name: this.download, href: this.href }); };
      return el;
    },
    getElementById: () => null, addEventListener() {},
    querySelectorAll: sel => body.querySelectorAll(sel)
  };
  const context = {
    db: {
      settings: { name: "Eric's Designs", account: 'ERIC' },
      clients: [{ id: 'c1', name: 'Acme: "A/B" <Co>' }],
      documents: [
        { id: 'q1', type: 'Quotation', number: 'ED-0001', status: 'Sent', currency: 'INR', date: '2026-10-01', due: '2026-10-20', client: { id: 'c1', name: 'Acme: "A/B" <Co>' }, items: [{ name: 'Site', qty: 1, rate: 10000 }] },
        { id: 'p1', type: 'Proforma', number: 'ED-P-0002', status: 'Sent', currency: 'INR', date: '2026-10-02', client: { id: 'c1', name: 'Acme: "A/B" <Co>' }, items: [{ name: 'Site', qty: 1, rate: 10000 }], payments: [] },
        { id: 'i1', type: 'Invoice', number: 'ED-0003', status: 'Sent', currency: 'INR', date: '2026-10-01', due: '2026-10-08', client: { id: 'c1', name: 'Acme: "A/B" <Co>' }, items: [{ name: 'Site', qty: 1, rate: 10000, outsourced: { provider: 'Pixel Studio', cost: 6123.5 } }], payments: [{ id: 'pay1', date: '2026-10-05', amount: 4000, reference: 'UPI' }] }
      ]
    },
    totals, status: d => d.status, today: () => '2026-11-26',
    getPdfProfile: () => ({ title: 'INVOICE', accentColor: '#be9d4e', tableColor: '#1f2b1b', margin: 18 }),
    toast: m => toasts.push(m),
    console: { error: (...a) => { if (process.env.WE_DEBUG) console.log(...a); }, log() {} },
    fetch: async () => ({ ok: false }),
    Blob: class { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; blobs.push(this); } },
    URL: { createObjectURL: b => { urls.push(b); return 'blob:x'; }, revokeObjectURL() {} },
    setTimeout: fn => { fn(); return 0; },
    MutationObserver: class { constructor(cb) { observers.push(cb); } observe() {} },
    Uint8Array, Promise, TextEncoder, Math, Date, String, Number, Array, Object, JSON,
    document: doc,
    previewDoc: null, view: 'Clients', draft: null, selectedClient: null, HORIZONTAL_MORE_SECTIONS: [], HORIZONTAL_MORE_GROUPS: [{ items: [] }, { items: [] }],
    ...over
  };
  context.window = context;
  context.render = function () { renders.push(1); };
  const renders = [];
  vm.createContext(context);
  ['docx-engine.js', 'ledger-engine.js', 'client-ledger.js', 'word-export.js'].forEach(f => vm.runInContext(read(f), context));
  return { context, body, toasts, saved, blobs, renders, observers };
}

const onclickOf = el => el.getAttribute('onclick');

test('Download Word follows each Download PDF button with the same id', () => {
  const { context, body } = setup();
  const bar = new FakeEl('div');
  body.append(bar);
  bar.append(button("downloadDocumentPdf('q1')"));
  bar.append(button("downloadDocumentPdf('i1')"));
  bar.append(button("openDoc('i1')"));
  context.render();
  const kinds = bar.children.map(c => c.getAttribute('onclick'));
  assert.deepEqual(kinds, ["downloadDocumentPdf('q1')", "downloadDocumentWord('q1')", "downloadDocumentPdf('i1')", "downloadDocumentWord('i1')", "openDoc('i1')"]);
  assert.equal(bar.children[1].textContent, 'Download Word');
});

test('receipt PDF buttons get a receipt Word button', () => {
  const { context, body } = setup();
  context.previewDoc = { id: 'i1', type: 'Invoice' };
  const bar = body.append(new FakeEl('div'));
  bar.append(button('downloadPaymentReceiptPdf()'));
  context.render();
  assert.equal(bar.children.length, 2);
  assert.equal(onclickOf(bar.children[1]), "downloadReceiptWord('i1')");
});

test('re-render does not duplicate Word buttons', () => {
  const { context, body } = setup();
  context.previewDoc = { id: 'i1', type: 'Invoice' };
  const bar = body.append(new FakeEl('div'));
  bar.append(button("downloadDocumentPdf('i1')"));
  bar.append(button('downloadPaymentReceiptPdf()'));
  bar.append(button('', { class: 'primary ledger-download' }));
  bar.children[2].setAttribute('onclick', "crmClientLedger.download('c1')");
  context.render(); context.render(); context.crmWordExport.decorate(body);
  assert.equal(bar.children.filter(c => c.getAttribute('data-word-export')).length, 3);
  assert.equal(bar.children.length, 6);
});

test('statement Word button sits next to the statement Download PDF', () => {
  const { context, body } = setup();
  const bar = body.append(new FakeEl('div'));
  bar.append(button("crmClientLedger.download('c1')", { class: 'primary ledger-download' }));
  context.render();
  assert.equal(onclickOf(bar.children[1]), "crmClientLedger.downloadWord('c1')");
  assert.equal(typeof context.crmClientLedger.downloadWord, 'function');
});

test('downloadDocumentWord saves <number> <client>.docx with the Word MIME type and a zip', async () => {
  const { context, saved, blobs, toasts } = setup();
  await context.downloadDocumentWord('i1');
  assert.equal(saved.length, 1);
  // Windows-forbidden characters (: " / < >) are stripped.
  assert.equal(saved[0].name, 'ED-0003 Acme A B Co.docx');
  assert.ok(!/[\\/:*?"<>|]/.test(saved[0].name));
  assert.equal(blobs[0].type, WORD_MIME);
  const bytes = blobs[0].parts[0];
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');
  assert.deepEqual(toasts, ['Creating Word file…', 'Word file downloaded.']);
});

test('quotation and proforma download too; receipt file name has Receipt', async () => {
  const { context, saved, blobs } = setup();
  await context.downloadDocumentWord('q1');
  await context.downloadDocumentWord('p1');
  await context.downloadReceiptWord('i1');
  assert.deepEqual(saved.map(s => s.name), ['ED-0001 Acme A B Co.docx', 'ED-P-0002 Acme A B Co.docx', 'ED-0003 Receipt Acme A B Co.docx']);
  blobs.forEach(b => assert.equal(String.fromCharCode(b.parts[0][0], b.parts[0][1]), 'PK'));
});

test('Word file never carries provider names or costs', async () => {
  const { context, blobs } = setup();
  await context.downloadDocumentWord('i1');
  const text = Buffer.from(blobs[0].parts[0]).toString('latin1');
  assert.ok(!text.includes('Pixel Studio'));
  assert.ok(!text.includes('6,123'));
});

test('statement Word downloads a .docx named like the PDF', async () => {
  const { context, saved, blobs } = setup();
  context.selectedClient = 'c1';
  // Build the ledger state the profile section would have (renders the section once).
  context.crmClientLedger.set('currency', 'INR');
  const state = context.crmClientLedger.state();
  assert.equal(typeof state, 'object');
  await context.crmWordExport.downloadStatementWord('c1');
  assert.equal(saved.length, 1);
  assert.match(saved[0].name, /^Statement Acme A B Co INR 2026-11-26\.docx$/);
  assert.equal(blobs[0].type, WORD_MIME);
  assert.equal(String.fromCharCode(blobs[0].parts[0][0], blobs[0].parts[0][1]), 'PK');
});

test('errors toast the message', async () => {
  const { context, toasts, saved } = setup();
  context.crmDocx.documentDocx = () => { throw new Error('boom'); };
  await context.downloadDocumentWord('i1');
  assert.equal(toasts[toasts.length - 1], 'boom');
  assert.equal(saved.length, 0);
  await context.downloadDocumentWord('nope');
  assert.equal(toasts[toasts.length - 1], 'Document not found.');
  await context.downloadReceiptWord('q1');
  assert.equal(toasts[toasts.length - 1], 'Record a payment before creating a receipt.');
});

test('logo bytes are read from the png header and passed to the engine', async () => {
  const png = new Uint8Array(40);
  [0x89, 0x50, 0x4e, 0x47].forEach((v, i) => { png[i] = v; });
  png[19] = 120; png[23] = 60;
  const seen = [];
  const { context } = setup({ fetch: async () => ({ ok: true, arrayBuffer: async () => png.buffer }) });
  const real = context.crmDocx.documentDocx;
  context.crmDocx.documentDocx = (record, type, opts) => { seen.push(opts); return real(record, type, opts); };
  await context.downloadDocumentWord('i1');
  assert.equal(seen[0].logo.type, 'png');
  assert.equal(seen[0].logo.widthPx, 120);
  assert.equal(seen[0].logo.heightPx, 60);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 50, 0, 80, 3, 1, 0x22, 0, 2, 0x11, 0, 3, 0x11, 0]);
  const logo = context.crmWordExport.logoFromBytes(jpeg);
  assert.equal(logo.type, 'jpeg');
  assert.equal(logo.widthPx, 80);
  assert.equal(logo.heightPx, 50);
});

test('file name helper strips forbidden characters', () => {
  const { context } = setup();
  assert.equal(context.crmWordExport.fileName('A\\B/C', 'x:y*z?"<>|w'), 'A B C x y z w.docx');
  assert.equal(context.crmWordExport.fileName('', ''), 'Document.docx');
});

function previewButton(title) {
  const b = button('', { id: 'nativePreviewDownload' });
  b.closest = () => ({ querySelector: () => ({ textContent: title }) });
  return b;
}
const xmlText = blob => Buffer.from(blob.parts[0]).toString('latin1');

test('draft preview Word button exports the live preview, not the stale saved copy', async () => {
  const { context, body, blobs } = setup();
  const saved = context.db.documents.find(d => d.id === 'q1');
  saved.items[0].rate = 1000;
  context.previewDoc = { ...JSON.parse(JSON.stringify(saved)), items: [{ name: 'Site', qty: 1, rate: 2500 }] };
  const bar = body.append(new FakeEl('div'));
  bar.append(previewButton('Quotation preview'));
  context.render();
  assert.equal(onclickOf(bar.children[1]), "downloadDocumentWord('q1', true)");
  await context.downloadDocumentWord('q1', true);
  assert.ok(xmlText(blobs[0]).includes('2,500'));
  assert.ok(!xmlText(blobs[0]).includes('1,000'));
  // Without the preview flag the saved copy is exported.
  await context.downloadDocumentWord('q1');
  assert.ok(xmlText(blobs[1]).includes('1,000'));
});

test('preview button detects document vs payment receipt', () => {
  const { context, body } = setup();
  context.previewDoc = { id: 'i1', type: 'Invoice', payments: [{ amount: 1 }] };
  const doc = body.append(new FakeEl('div')), rec = body.append(new FakeEl('div'));
  doc.append(previewButton('Invoice preview'));
  rec.append(previewButton('Payment receipt preview'));
  context.render();
  assert.equal(onclickOf(doc.children[1]), "downloadDocumentWord('i1', true)");
  assert.equal(onclickOf(rec.children[1]), "downloadReceiptWord('i1')");
});

test('non-matching download buttons get no Word button', () => {
  const { context, body } = setup();
  const bar = body.append(new FakeEl('div'));
  bar.append(button("downloadTransactionReceipt('t1')"));
  bar.append(button("processShare('i1','download',0)"));
  bar.append(button("downloadPreviewPdf()"));
  bar.append(button('', { class: 'primary' }));
  context.render();
  assert.equal(bar.children.length, 4);
  assert.ok(bar.children.every(c => !c.getAttribute('data-word-export')));
});

test('MutationObserver callback decorates buttons inserted after load', () => {
  const { context, body, observers } = setup();
  assert.equal(observers.length, 1);
  const bar = body.append(new FakeEl('div'));
  bar.append(button("downloadDocumentPdf('q1')"));
  assert.equal(bar.children.length, 1);
  observers[0]();
  assert.equal(bar.children.length, 2);
  assert.equal(onclickOf(bar.children[1]), "downloadDocumentWord('q1')");
  observers[0]();
  assert.equal(bar.children.length, 2);
});

test('statement Word button keeps the PDF button classes minus primary', () => {
  const { context, body } = setup();
  const bar = body.append(new FakeEl('div'));
  bar.append(button("crmClientLedger.download('c1')", { class: 'primary ledger-download' }));
  context.render();
  assert.equal(bar.children[1].className, 'ledger-download');
});
