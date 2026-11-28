'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createConfirm } = require('../confirm-dialog.js');

// A fake button whose click() runs a handler, like an inline onclick.
function setup(handler, opts = {}) {
  let t = 1000;
  const dialogs = [];
  const native = [];
  const api = createConfirm({
    now: () => t,
    nativeConfirm: msg => { native.push(msg); return opts.nativeAnswer ?? false; },
    showDialog: (msg, answer) => dialogs.push({ msg, answer })
  });
  const button = {
    tagName: 'BUTTON',
    closest() { return this; },
    click() { api.noteClick(this); handler(api.confirm); }
  };
  return { api, button, dialogs, native, tick: ms => { t += ms; } };
}

test('a click shows the in-app box and does nothing until OK', () => {
  let deleted = 0;
  const s = setup(confirm => { if (!confirm('Delete client X?')) return; deleted++; });
  s.button.click();
  assert.equal(deleted, 0);
  assert.equal(s.dialogs.length, 1);
  assert.equal(s.dialogs[0].msg, 'Delete client X?');
  assert.equal(s.native.length, 0);
  s.dialogs[0].answer(true);
  assert.equal(deleted, 1, 'OK replays the click and the action runs once');
});

test('Cancel runs nothing', () => {
  let deleted = 0;
  const s = setup(confirm => { if (!confirm('Delete client X?')) return; deleted++; });
  s.button.click();
  s.dialogs[0].answer(false);
  assert.equal(deleted, 0);
});

test('approval is single-use: the next click asks again', () => {
  let deleted = 0;
  const s = setup(confirm => { if (!confirm('Permanently delete this document?')) return; deleted++; });
  s.button.click();
  s.dialogs[0].answer(true);
  s.tick(100);
  s.button.click();
  assert.equal(deleted, 1);
  assert.equal(s.dialogs.length, 2, 'second click shows the box again');
});

test('a handler that asks twice asks each question once', () => {
  let done = 0;
  const s = setup(confirm => {
    if (!confirm('First?')) return;
    if (!confirm('Second?')) return;
    done++;
  });
  s.button.click();
  s.dialogs[0].answer(true);
  assert.equal(s.dialogs.length, 2);
  assert.equal(s.dialogs[1].msg, 'Second?');
  s.dialogs[1].answer(true);
  assert.equal(s.dialogs.length, 2, 'First? is not asked again');
  assert.equal(done, 1);
});

test('confirm not started by a click uses the native pop-up', () => {
  const s = setup(() => {}, { nativeAnswer: true });
  assert.equal(s.api.confirm('Close this editor?'), true);
  assert.deepEqual(s.native, ['Close this editor?']);
  assert.equal(s.dialogs.length, 0);
});

test('a stale click does not count as the trigger', () => {
  const s = setup(() => {});
  s.api.noteClick(s.button);
  s.tick(5000);
  s.api.confirm('Close this editor?');
  assert.equal(s.native.length, 1);
});

test('sync conflict prompts always stay native', () => {
  const s = setup(confirm => confirm('ED-0081 is already used by another document. Restore this one as ED-0090?'));
  s.button.click();
  assert.equal(s.dialogs.length, 0);
  assert.equal(s.native.length, 1);
});

test('form fields are never replayed', () => {
  const s = setup(() => {});
  s.api.noteClick({ tagName: 'INPUT', closest() { return this; } });
  s.api.confirm('Apply?');
  assert.equal(s.native.length, 1);
});
