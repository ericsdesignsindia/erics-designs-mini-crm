'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'pipeline-compact.js'), 'utf8');
const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function load(extra = {}) {
  const context = {
    fmt: (doc, value) => `${doc.currency || 'INR'} ${value}`,
    status: doc => doc.status,
    docLabel: type => type,
    esc,
    ...extra
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  return context;
}

const client = { id: 'c1', name: 'Acme & Co', phone: '555', email: 'a@x.com', source: 'Referral' };
const docEntry = value => ({ id: 'document-d1', kind: 'document', stage: 'Proposal sent', client, value, document: { id: 'd1', type: 'Quotation', number: 'Q-1', project: 'Logo', status: 'Sent', currency: 'INR' } });
const leadEntry = { id: 'client-c1', kind: 'client', stage: 'New lead', client };

test('document card', () => {
  const data = load().crmPipelineCompact.cardData(docEntry(12000));
  assert.equal(data.kind, 'document');
  assert.equal(data.title, 'Acme & Co');
  assert.equal(data.amountText, 'INR 12000');
  assert.equal(data.statusText, 'Sent');
});

test('amount not set', () => {
  assert.equal(load().crmPipelineCompact.cardData(docEntry(0)).amountText, 'not set');
});

test('lead card', () => {
  const data = load().crmPipelineCompact.cardData(leadEntry);
  assert.equal(data.kind, 'client');
  assert.equal(data.amountText, '');
  assert.equal(data.statusText, 'Lead');
});

test('wrapped pipeline renders compact draggable cards with a details panel', () => {
  const entries = [docEntry(12000), leadEntry];
  const context = load({
    pipeline() { return 'old'; },
    pipelineEntries: () => entries,
    STAGES: ['New lead', 'Proposal sent'],
    pageHeader: title => `<header>${title}</header>`,
    leadScoreMarkup: () => '<span class="score"></span>',
    db: { tasks: [{ clientId: 'c1', due: '2026-12-01', done: false }] },
    render: () => {},
    pipelineDrop() {},
    pipelineDocumentDrag() {}
  });
  vm.runInContext(source, context);
  assert.ok(context.pipeline.compactWrapped);
  vm.runInContext(source, context);
  const html = context.pipeline();
  assert.match(html, /compact-card/);
  assert.match(html, /draggable="true" ondragstart="pipelineDocumentDrag\(event,'d1'\)"/);
  assert.match(html, /ondrop="[^"]*pipelineDrop\('Proposal sent',event\)"/);
  assert.match(html, /Acme &amp; Co/);
  assert.doesNotMatch(html, /Open client profile/);
  context.pipelineCardOpen('client-c1');
  const withPanel = context.pipeline();
  const lanes = withPanel.slice(0, withPanel.indexOf('id="pipelineCardPanel"'));
  assert.doesNotMatch(lanes, /Open client profile/);
  assert.match(withPanel, /id="pipelineCardPanel" class="pipeline-card-panel" role="dialog"/);
  assert.match(withPanel, /2026-12-01/);
  assert.match(withPanel, /Open client profile →/);
  context.pipelineCardClose();
  assert.doesNotMatch(context.pipeline(), /pipelineCardPanel/);
});

test('open profile clears the panel, Escape acts only on Pipeline, contact shows client.contact', () => {
  let keydown = null;
  const lead = { id: 'client-c1', kind: 'client', stage: 'New lead', client: { id: 'c1', name: 'Acme', contact: 'Asha', phone: '555', email: 'a@x.com' } };
  const context = load({
    view: 'Pipeline',
    pipeline() { return 'old'; },
    pipelineEntries: () => [lead],
    STAGES: ['New lead'],
    pageHeader: title => `<header>${title}</header>`,
    leadScoreMarkup: () => '',
    db: { tasks: [] },
    render: () => {},
    document: { addEventListener: (type, fn) => { if (type === 'keydown') keydown = fn; }, querySelector: () => null }
  });
  context.pipelineCardOpen('client-c1');
  const html = context.pipeline();
  assert.match(html, /Asha · 555 · a@x\.com/);
  assert.match(html, /pipelineCardClose\(true\)/);
  context.pipelineCardClose(true);
  assert.doesNotMatch(context.pipeline(), /pipelineCardPanel/);
  context.pipelineCardOpen('client-c1');
  context.view = 'Clients';
  keydown({ key: 'Escape' });
  assert.match(context.pipeline(), /pipelineCardPanel/);
  context.view = 'Pipeline';
  keydown({ key: 'Escape' });
  assert.doesNotMatch(context.pipeline(), /pipelineCardPanel/);
});
