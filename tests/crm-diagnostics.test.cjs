'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { makeLog, install, MAX, KEY } = require('../crm-diagnostics.js');

function memoryStorage() {
  const data = {};
  return { getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, data };
}

function fakeWindow() {
  const listeners = {};
  const docListeners = {};
  const storage = memoryStorage();
  const win = {
    localStorage: storage,
    location: { pathname: '/classic.html', href: 'https://x/classic.html' },
    navigator: { userAgent: 'test', onLine: true, clipboard: { writeText: async () => {} } },
    console: { error() {} },
    setInterval() { return 0; },
    setTimeout(fn) { win.__timers.push(fn); return 0; },
    __timers: [],
    confirm: () => false,
    alert: () => {},
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    eval: expr => { const name = /typeof (\w+)/.exec(expr)[1]; return win.__globals[name]; },
    __globals: { view: 'Clients', draft: null, recordDraft: { id: 'c1' }, erpConflict: false, erpDirty: false },
    __emit(type, ev) { (listeners[type] || []).forEach(fn => fn(ev)); },
    document: {
      hidden: false,
      body: null,
      querySelectorAll: () => [],
      querySelector: () => null,
      getElementById: () => null,
      addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
      __emit(type, ev) { (docListeners[type] || []).forEach(fn => fn(ev)); }
    }
  };
  return win;
}

test('log keeps only the newest entries and survives re-reading', () => {
  const storage = memoryStorage();
  const log = makeLog(storage);
  for (let i = 0; i < MAX + 20; i++) log.add('dead-click', 'button ' + i);
  const again = makeLog(storage).read();
  assert.equal(again.length, MAX);
  assert.equal(again[again.length - 1].detail, 'button ' + (MAX + 19));
  assert.ok(storage.getItem(KEY));
});

test('confirm pop-ups are logged with the answer and the CRM state', () => {
  const win = fakeWindow();
  const diag = install(win);
  assert.equal(win.confirm('Close this editor?'), false);
  const text = diag.dump();
  assert.match(text, /confirm-open\s+Close this editor\?\s+\[view=Clients recordDraft\]/);
  assert.match(text, /confirm-closed\s+after 0s answer=Cancel/);
});

test('errors and failed API calls are logged', async () => {
  const win = fakeWindow();
  win.fetch = async () => ({ status: 500 });
  const diag = install(win);
  win.__emit('error', { message: 'boom', filename: 'https://x/crm.js', lineno: 12 });
  await win.fetch('https://api/api/workspaces/main');
  const text = diag.dump();
  assert.match(text, /error\s+boom @ crm\.js:12/);
  assert.match(text, /api-failed\s+500 https:\/\/api\/api\/workspaces\/main/);
});

test('a click that changes nothing is logged as a dead click', () => {
  const win = fakeWindow();
  const diag = install(win);
  const button = {
    tagName: 'BUTTON', id: '', title: '', textContent: 'Save', disabled: false,
    getAttribute: n => (n === 'onclick' ? 'saveDoc()' : null),
    closest() { return button; }, contains: () => true
  };
  win.document.__emit('click', { target: button, isTrusted: true });
  win.__timers.forEach(fn => fn());
  assert.match(diag.dump(), /dead-click\s+button "Save" onclick=saveDoc\(\)/);
});

test('never records typed values', () => {
  const win = fakeWindow();
  const diag = install(win);
  const input = { tagName: 'INPUT', closest: () => null };
  win.document.__emit('click', { target: input, isTrusted: true });
  win.__timers.forEach(fn => fn());
  assert.doesNotMatch(diag.dump(), /INPUT|input/);
});
