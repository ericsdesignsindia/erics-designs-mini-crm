'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

for (const page of ['classic.html', 'index.html']) {
  test(`${page} loads the Fernly look last`, () => {
    const html = read(page);
    const css = html.indexOf('fernly-ui.css'), lastSkin = html.indexOf('cirrel-ui.css');
    assert.ok(css > lastSkin && lastSkin > 0, 'fernly-ui.css comes after the older skins');
    const theme = html.indexOf('fernly-theme.js'), dash = html.indexOf('fernly-dashboard.js'), home = html.indexOf('workspace-home.js');
    assert.ok(home > 0 && theme > home && dash > theme, 'theme then dashboard, after the classic Overview');
    const pages = html.indexOf('fernly-pages.js');
    assert.ok(pages > dash, 'page kit after the dashboard');
  });
}

test('every Fernly style rule is switched off by the Classic look', () => {
  const css = read('fernly-ui.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = css.split('}').map(b => b.split('{')[0].trim()).filter(s => s && !s.startsWith('@') && !/^(from|to|\d+%)/.test(s));
  // Split a selector list at top-level commas only (not inside :is(...)).
  const parts = s => { const out = []; let depth = 0, cur = ''; for (const ch of s) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map(x => x.trim()); };
  const unscoped = selectors.filter(s => parts(s).some(part => !/fy-on|^html body\.ea360-interface:not\(#fy-x\) (#app )?\.fy-/.test(part)));
  assert.deepEqual(unscoped, []);
});

test('the build copies the Fernly files', () => {
  const sync = read('scripts/sync-dist.cjs');
  ['fernly-ui.css', 'fernly-theme.js', 'fernly-dashboard.js', 'fernly-pages.js'].forEach(f => assert.ok(sync.includes(`'${f}'`), f));
});
