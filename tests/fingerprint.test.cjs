'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { fingerprintHtml, contentHash } = require('../scripts/fingerprint.cjs');

const files = { 'crm.js': Buffer.from('a'), 'cirrel-ui.css': Buffer.from('b'), 'favicon.svg': Buffer.from('c') };
const read = p => files[p] || null;

test('local scripts and styles get a content hash, replacing any old tag', () => {
  const html = '<script src="./crm.js?v=20261126-old"></script><link rel="stylesheet" href="./cirrel-ui.css">';
  const out = fingerprintHtml(html, read);
  assert.ok(out.includes(`./crm.js?v=${contentHash(files['crm.js'])}"`));
  assert.ok(out.includes(`./cirrel-ui.css?v=${contentHash(files['cirrel-ui.css'])}"`));
  assert.ok(!out.includes('20261126-old'));
});

test('a changed file gets a different URL', () => {
  const html = '<script src="./crm.js"></script>';
  const before = fingerprintHtml(html, read);
  const after = fingerprintHtml(html, p => (p === 'crm.js' ? Buffer.from('changed') : read(p)));
  assert.notEqual(before, after);
});

test('external URLs, links and missing files are left alone', () => {
  const html = '<script src="https://cdn.example.com/x.js"></script><a href="./lead-form.html">x</a><script src="./missing.js?v=1"></script>';
  assert.equal(fingerprintHtml(html, read), html);
});
