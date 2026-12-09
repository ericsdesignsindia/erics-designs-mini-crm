// Fernly dashboard (2026-12-09): the Overview page in the Fernly layout, built
// from live CRM data. Money is cash basis and INR only (AED shown separately,
// never added to rupees). Only replaces Overview while the Fernly look is on.
// CRM globals (db, today, totals, status, nav, editTask) are used bare.
(function () {
  'use strict';
  if (window.__fernlyDashboardInstalled) return;
  window.__fernlyDashboardInstalled = true;
  const classicOverview = window.overview;
  const isOn = () => !window.crmAppearance || window.crmAppearance.isOn();

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = v => '₹' + Math.round(Number(v) || 0).toLocaleString('en-IN');
  const aed = v => 'AED ' + Math.round(Number(v) || 0).toLocaleString('en-AE');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const showDate = d => (/^\d{4}-\d{2}-\d{2}/.test(d || '') ? +d.slice(8, 10) + ' ' + MONTHS[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4) : 'No date');
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const cur = d => (d && d.currency === 'AED' ? 'AED' : 'INR');
  const arrow = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"/></svg>';

  // ---- data ---------------------------------------------------------------
  function money() {
    const now = today();
    const L = window.crmLedger;
    const opts = { totalsFn: totals, statusFn: typeof status === 'function' ? status : undefined, today: now };
    const ov = L ? L.overview(db, opts) : { rows: [], totals: {} };
    const t = ov.totals.INR || { outstanding: 0, overdue: 0 };
    const tAed = ov.totals.AED || { outstanding: 0, overdue: 0 };
    const fy = L ? L.presetRange('this-fy', now) : { from: '', to: '' };
    const month = now.slice(0, 7);
    // Cash and billing by month, from the same ledger entries the Ledger page uses.
    const byMonth = {};
    let billedFy = 0, receivedMonth = 0, receivedLastMonth = 0;
    const lastMonth = (() => { const y = +now.slice(0, 4), m = +now.slice(5, 7); return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'); })();
    if (L) ov.rows.filter(r => r.currency === 'INR').forEach(r => {
      L.clientStatement(db, r.clientId, { ...opts, currency: 'INR' }).rows.forEach(e => {
        const k = String(e.date || '').slice(0, 7);
        if (e.kind === 'payment' && e.paid) {
          byMonth[k] = (byMonth[k] || 0) + e.paid;
          if (k === month) receivedMonth += e.paid;
          if (k === lastMonth) receivedLastMonth += e.paid;
        }
        if (e.kind === 'invoice' && e.charged && e.date >= fy.from && e.date <= fy.to) billedFy += e.charged;
      });
    });
    // Unpaid balance by due month (INR invoices still open).
    const dueByMonth = {};
    (db.documents || []).forEach(d => {
      if (d.type !== 'Invoice' || d.status === 'Cancelled' || cur(d) !== 'INR') return;
      const bal = Number((totals(d) || {}).balance) || 0;
      if (bal > 0.005) { const k = String(d.due || d.date || '').slice(0, 7); dueByMonth[k] = (dueByMonth[k] || 0) + bal; }
    });
    return { t, tAed, billedFy, receivedMonth, receivedLastMonth, byMonth, dueByMonth, overdueClients: ov.rows.filter(r => r.currency === 'INR' && r.overdue > 0.005).length, month };
  }

  function lastMonths(n) {
    const now = today();
    let y = +now.slice(0, 4), m = +now.slice(5, 7);
    const out = [];
    for (let i = 0; i < n; i++) { out.unshift({ key: y + '-' + String(m).padStart(2, '0'), label: MONTHS[m - 1] }); m--; if (!m) { m = 12; y--; } }
    return out;
  }

  function upcomingBills() {
    const now = today(), until = addDays(now, 14), out = [];
    const R = window.crmRetainers, S = window.crmSubscriptions;
    if (R) (db.retainers || []).forEach(r => {
      const p = R.nextPeriod(r, addDays(now, -1));
      if (!p || p.date > until) return;
      const client = (db.clients || []).find(c => c.id === r.clientId) || {};
      out.push({ date: p.date, title: client.name || 'Retainer', sub: 'Retainer invoice · ' + p.label, amount: R.monthlyTotal(r), currency: r.currency === 'AED' ? 'AED' : 'INR', kind: 'in' });
    });
    // Bills to pay: every unpaid vendor bill due in the window (subscription bills are created 3 days ahead).
    const billIds = new Set();
    (db.vendorBills || []).forEach(b => {
      const due = String(b.due || b.dueDate || b.date || '');
      if (/paid|cancel/i.test(String(b.status || '')) || !due || due > until) return;
      billIds.add(b.id);
      out.push({ date: due, title: b.vendor || b.name || 'Bill', sub: (due < now ? 'Overdue bill' : 'Bill to pay') + (b.note || b.description ? ' · ' + (b.note || b.description) : ''), amount: Number(b.amount) || 0, currency: b.currency === 'AED' ? 'AED' : 'INR', kind: 'out', late: due < now });
    });
    // Subscription payments in the window whose bill is not created yet.
    if (S) (db.recurringExpenses || []).forEach(s => {
      if (S.isActive && !S.isActive(s, now)) return;
      const p = S.nextPeriod(s, now);
      if (!p || p.date > until || (S.billId && billIds.has(S.billId(s, p.key)))) return;
      out.push({ date: p.date, title: s.name || s.vendor || 'Subscription', sub: 'Subscription · ' + (s.vendor || ''), amount: Number(s.amount) || 0, currency: s.currency === 'AED' ? 'AED' : 'INR', kind: 'out' });
    });
    return out.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
  }

  function projectStats() {
    const list = Array.isArray(db.projects) ? db.projects : [];
    const ended = list.filter(p => p.status === 'Completed').length;
    const running = list.filter(p => p.status === 'In progress').length;
    return { total: list.length, ended, running, pending: list.length - ended - running, list };
  }

  // Same cards as the Pipeline board (pipelineEntries in crm.js), so the numbers match.
  function pipelineStages() {
    const stages = ['New lead', 'Contacted', 'Proposal sent', 'Won', 'Lost'];
    const entries = typeof pipelineEntries === 'function' ? pipelineEntries() : (db.clients || []).map(c => ({ stage: c.stage }));
    return stages.map(stage => {
      const list = entries.filter(e => e.stage === stage);
      const value = list.filter(e => e.value && (e.currency || 'INR') === 'INR').reduce((s, e) => s + (Number(e.value) || 0), 0);
      return { stage, count: list.length, value };
    });
  }

  // ---- pieces -------------------------------------------------------------
  function stat(area, title, value, note, opts) {
    const o = opts || {};
    return `<article class="fy-card fy-stat ${o.hero ? 'fy-hero' : ''}" style="grid-area:${area}">
      <div class="fy-stat-top"><h2>${esc(title)}</h2><button type="button" class="fy-arrow" onclick="${o.go}" aria-label="Open ${esc(title)}">${arrow}</button></div>
      <p class="fy-stat-value" data-fy-count="${Math.round(o.raw || 0)}" data-fy-prefix="₹">${esc(value)}</p>
      <p class="fy-stat-note">${o.tag ? `<span class="fy-tag">${esc(o.tag)}</span>` : ''}${esc(note)}</p></article>`;
  }

  function barsCard(m) {
    const months = lastMonths(7);
    const vals = months.map(x => ({ ...x, got: m.byMonth[x.key] || 0, due: m.dueByMonth[x.key] || 0 }));
    const max = Math.max(1, ...vals.map(v => v.got + v.due));
    const bars = vals.map((v, i) => {
      const h = Math.max(8, Math.round((v.got + v.due) / max * 100));
      const empty = !(v.got + v.due);
      const gotShare = empty ? 0 : v.got / (v.got + v.due) * 100;
      const isNow = v.key === m.month;
      const tip = empty ? `${v.label}: nothing received or due` : `${v.label}: received ${inr(v.got)}${v.due ? ` · due ${inr(v.due)}` : ''}`;
      return `<li><button type="button" class="fy-bar ${isNow ? 'is-now' : ''}" style="height:${h}%;--d:${i}" data-tip="${esc(tip)}" aria-label="${esc(tip)}" onmouseenter="crmFernly.tip(this)" onfocus="crmFernly.tip(this)" onclick="crmFernly.tip(this)">
        <span class="fy-bar-due ${empty ? 'fy-bar-empty' : 'fy-hatch'}"></span><span class="fy-bar-got" style="height:${gotShare}%"></span></button><span class="fy-bar-label">${v.label}</span></li>`;
    }).join('');
    return `<section class="fy-card fy-bars" style="grid-area:an" aria-labelledby="fyBarsH"><div class="fy-card-head"><h2 id="fyBarsH">Collections</h2><span class="fy-legend"><i class="fy-dot-solid"></i>Received<i class="fy-hatch fy-dot"></i>Due, unpaid</span></div>
      <ol class="fy-bar-list">${bars}</ol><div class="fy-tip" aria-hidden="true"></div></section>`;
  }

  function remindersCard() {
    const C = window.crmReminderCenter;
    const groups = C ? C.dueGroups() : [];
    const amount = groups.reduce((s, g) => s + (g.cur === 'INR' ? g.due.reduce((a, d) => a + (Number(window.crmPaymentReminderCore ? window.crmPaymentReminderCore.balance(d.doc) : 0) || 0), 0) : 0), 0);
    const first = groups[0];
    const dueTasks = (db.tasks || []).filter(t => !t.done && t.due && t.due <= today()).length;
    return `<section class="fy-card fy-reminders" style="grid-area:re" aria-label="Reminders"><h2>Reminders</h2>
      <p class="fy-rem-title">${groups.length ? `${groups.length} payment reminder${groups.length === 1 ? '' : 's'} ready` : 'No payment reminders due'}</p>
      <p class="fy-rem-sub">${groups.length ? `${esc(first.client.name || 'Client')}${groups.length > 1 ? ` and ${groups.length - 1} more` : ''} · ${inr(amount)} due` : 'They appear here on each reminder date.'}<br>${dueTasks} follow-up${dueTasks === 1 ? '' : 's'} due today or earlier</p>
      <button type="button" class="primary fy-wide" onclick="nav('Payment reminders')">Open reminders</button></section>`;
  }

  function projectsCard(ps) {
    const pico = ['api', 'flow', 'dash', 'speed', 'qa'];
    const rows = ps.list.filter(p => p.status !== 'Completed').sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))).slice(0, 6).map((p, i) => {
      const client = (db.clients || []).find(c => c.id === p.clientId);
      const late = p.due && p.due < today();
      return `<li><span class="fy-pico fy-pico-${pico[i % pico.length]}" aria-hidden="true"></span><span class="fy-li-text"><b>${esc(p.name || 'Untitled project')}</b><small class="${late ? 'fy-late' : ''}">${esc(client ? client.name + ' · ' : '')}Due ${esc(showDate(p.due))}</small></span></li>`;
    }).join('');
    return `<section class="fy-card fy-projects" style="grid-area:pr" aria-label="Projects"><div class="fy-card-head"><h2>Projects</h2><button type="button" class="fy-chip" onclick="nav('Projects')">＋ New</button></div>
      <ul class="fy-list">${rows || '<li class="fy-empty">No open projects.</li>'}</ul></section>`;
  }

  function billsCard() {
    const bills = upcomingBills();
    const rows = bills.map(b => `<li><span class="fy-date"><b>${+b.date.slice(8, 10)}</b><small>${MONTHS[+b.date.slice(5, 7) - 1]}</small></span><span class="fy-li-text"><b>${esc(b.title)}</b><small>${esc(b.sub)}</small></span><span class="fy-amt ${b.kind}${b.late ? ' late' : ''}">${b.kind === 'out' ? '−' : '+'}${esc(b.currency === 'AED' ? aed(b.amount) : inr(b.amount))}</span></li>`).join('');
    return `<section class="fy-swirl fy-card fy-billscard" style="grid-area:tr" aria-label="Upcoming bills"><h2>Upcoming bills</h2><p class="fy-sub-light">Next 14 days: retainer invoices in, subscription bills out</p>
      <ul class="fy-list fy-list-light">${rows || '<li class="fy-empty">Nothing due in the next 14 days.</li>'}</ul></section>`;
  }

  function tasksCard() {
    const now = today();
    const list = (db.tasks || []).filter(t => !t.done || (t.doneAt || t.completedAt || '').slice(0, 10) >= addDays(now, -3))
      .sort((a, b) => (a.done - b.done) || String(a.due || '9').localeCompare(String(b.due || '9'))).slice(0, 6);
    const pill = t => t.done ? ['done', 'Done'] : t.due && t.due < now ? ['late', 'Overdue'] : t.due === now ? ['prog', 'Today'] : ['pend', 'Upcoming'];
    const rows = list.map(t => {
      const client = (db.clients || []).find(c => c.id === t.clientId);
      const [k, label] = pill(t);
      const name = client ? client.name : 'CRM';
      const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
      return `<li><button type="button" class="fy-row-btn" onclick="editTask('${esc(t.id)}')"><span class="fy-avatar" style="--h:${(name.charCodeAt(0) * 37) % 360}">${esc(initials)}</span><span class="fy-li-text"><b>${esc(t.title || 'Follow-up')}</b><small>${esc(name)}${t.due ? ' · Due ' + esc(showDate(t.due)) : ''}</small></span><span class="fy-pill fy-pill-${k}">${label}</span></button></li>`;
    }).join('');
    return `<section class="fy-card fy-tasks" style="grid-area:tm" aria-label="Follow-ups and tasks"><div class="fy-card-head"><h2>Follow-ups &amp; tasks</h2><button type="button" class="fy-chip" onclick="nav('Follow-ups')">Open all</button></div>
      <ul class="fy-list">${rows || '<li class="fy-empty">No follow-ups. All clear.</li>'}</ul></section>`;
  }

  function gaugeCard(ps) {
    const D = 'M32 120a98 98 0 0 1 196 0';
    const share = n => (ps.total ? n / ps.total * 100 : 0);
    let at = 0;
    const segs = [['ended', share(ps.ended), 'var(--fy-700)'], ['running', share(ps.running), 'var(--fy-strong)'], ['pending', share(ps.pending), 'url(#fyHatch)']].map(([k, len, stroke]) => { const s = { k, len, off: -at, stroke }; at += len; return s; });
    const paths = segs.reverse().map((s, i) => s.len < 0.5 ? '' : `<path d="${D}" pathLength="100" fill="none" stroke-width="44" stroke-linecap="round" style="stroke:${s.stroke};--len:${s.len};--off:${s.off};--d:${2 - i}" class="fy-arc"/>`).join('');
    const pct = Math.round(share(ps.ended));
    return `<section class="fy-card fy-gauge" style="grid-area:pg" aria-label="Project progress"><h2>Project progress</h2>
      <div class="fy-gauge-box"><svg viewBox="0 0 260 142" aria-hidden="true"><defs><pattern id="fyHatch" patternUnits="userSpaceOnUse" width="8" height="8"><rect width="8" height="8" style="fill:var(--fy-card)"/><path d="M-2 2l4-4M0 8l8-8M6 10l4-4" style="stroke:var(--fy-hatch);stroke-width:2"/></pattern></defs>
        <path d="${D}" pathLength="100" fill="none" stroke-width="44" stroke-linecap="round" style="stroke:var(--fy-muted)"/>${paths}</svg>
        <p><b data-fy-count="${pct}" data-fy-suffix="%">${pct}%</b><span>Projects completed</span></p></div>
      <ul class="fy-gauge-legend"><li><i style="background:var(--fy-700)"></i>Completed ${ps.ended}</li><li><i style="background:var(--fy-strong)"></i>In progress ${ps.running}</li><li><i class="fy-hatch"></i>Planned ${ps.pending}</li></ul></section>`;
  }

  function pipelineCard() {
    const st = pipelineStages();
    const max = Math.max(1, ...st.map(s => s.count));
    const rows = st.map(s => `<li><button type="button" class="fy-row-btn" onclick="nav('Pipeline')"><span class="fy-stage">${esc(s.stage)}</span><span class="fy-stage-bar"><i style="width:${Math.round(s.count / max * 100)}%"></i></span><b>${s.count}</b><small>${s.value ? inr(s.value) : '—'}</small></button></li>`).join('');
    return `<section class="fy-card fy-pipe" style="grid-area:pp" aria-label="Pipeline"><div class="fy-card-head"><h2>Pipeline</h2><button type="button" class="fy-chip" onclick="nav('Pipeline')">Open board</button></div><ul class="fy-list fy-pipe-list">${rows}</ul></section>`;
  }

  // ---- page ---------------------------------------------------------------
  function fernlyOverview() {
    const m = money(), ps = projectStats();
    const name = (window.crmAdminDisplayName && window.crmCurrentUser && window.crmAdminDisplayName(window.crmCurrentUser.username || '')) || 'Eric Rodgers';
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const changeNote = m.receivedLastMonth ? `${inr(m.receivedLastMonth)} last month` : 'Cash received';
    const aedNote = m.tAed.outstanding > 0.005 ? ` · plus ${aed(m.tAed.outstanding)}` : '';
    const title = `${hello}, ${name.split(' ')[0]}`;
    // Animate only when the Overview is opened; background refreshes redraw it quietly.
    const app = document.getElementById('app');
    const entering = !app || app.dataset.fyView !== 'Overview';
    window.__fyAnimateOverview = entering;
    const letters = entering ? [...title].map((c, i) => c === ' ' ? ' ' : `<span style="--c:${i}">${esc(c)}</span>`).join('') : esc(title);
    return `<div class="fy-dash${entering ? '' : ' fy-still'}">
      <div class="fy-head"><div><h1 class="${entering ? 'fy-rise' : ''}" aria-label="${esc(title)}"><span aria-hidden="true">${letters}</span></h1><p class="sub">Your money, projects and follow-ups, in one calm place.</p></div>
        <div class="fy-head-actions"><button type="button" class="primary" onclick="newDoc('Invoice')">＋ New invoice</button><button type="button" onclick="newDoc('Quotation')">＋ Quotation</button></div></div>
      <div class="fy-grid">
        ${stat('s1', 'Billed this year', inr(m.billedFy), 'Invoices since 1 April', { hero: true, raw: m.billedFy, go: "nav('Documents')" })}
        ${stat('s2', 'Received this month', inr(m.receivedMonth), changeNote, { raw: m.receivedMonth, go: "nav('Ledger')" })}
        ${stat('s3', 'Pending payments', inr(m.t.outstanding), 'Still to collect' + aedNote, { raw: m.t.outstanding, go: "nav('Ledger')" })}
        ${stat('s4', 'Overdue', inr(m.t.overdue), `${m.overdueClients} client${m.overdueClients === 1 ? '' : 's'} past due`, { raw: m.t.overdue, go: "nav('Payment reminders')", tag: m.t.overdue > 0.005 ? '!' : '' })}
        ${barsCard(m)}
        ${remindersCard()}
        <div class="fy-side">${projectsCard(ps)}${billsCard()}</div>
        ${tasksCard()}
        ${gaugeCard(ps)}
        ${pipelineCard()}
      </div></div>`;
  }

  window.overview = function () {
    if (!isOn() || typeof today !== 'function') return classicOverview ? classicOverview.apply(this, arguments) : '';
    try { return fernlyOverview(); } catch (error) { console.error('Fernly dashboard error', error); return classicOverview ? classicOverview.apply(this, arguments) : ''; }
  };

  // ---- small interactions -------------------------------------------------
  function tip(bar) {
    const card = bar.closest('.fy-bars'); if (!card) return;
    const t = card.querySelector('.fy-tip'); if (!t) return;
    card.querySelectorAll('.fy-bar.sel').forEach(b => b.classList.remove('sel'));
    bar.classList.add('sel');
    t.textContent = bar.dataset.tip;
    const cr = card.getBoundingClientRect(), br = bar.getBoundingClientRect();
    t.style.transform = `translate(${Math.max(8, Math.min(cr.width - t.offsetWidth - 8, br.left + br.width / 2 - cr.left - t.offsetWidth / 2))}px, ${br.top - cr.top - t.offsetHeight - 10}px)`;
    t.classList.add('on');
  }

  // Count the stat numbers up once per visit.
  function countUp() {
    if (view !== 'Overview' || !isOn() || !window.__fyAnimateOverview) return;
    window.__fyAnimateOverview = false;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    document.querySelectorAll('.fy-dash [data-fy-count]').forEach(el => {
      if (el.dataset.fyDone) return;
      el.dataset.fyDone = '1';
      const to = +el.dataset.fyCount, pre = el.dataset.fyPrefix || '', suf = el.dataset.fySuffix || '';
      const final = el.textContent, start = performance.now(), dur = 1300;
      const step = now => {
        const p = Math.min(1, (now - start - 350) / dur);
        if (p < 0) { requestAnimationFrame(step); return; }
        const e = 1 - Math.pow(1 - p, 3);
        el.textContent = p >= 1 ? final : pre + Math.round(to * e).toLocaleString('en-IN') + suf;
        if (p < 1) requestAnimationFrame(step);
      };
      el.textContent = pre + '0' + suf;
      requestAnimationFrame(step);
    });
    const first = document.querySelector('.fy-bars .fy-bar.is-now') || document.querySelector('.fy-bars .fy-bar:last-child');
    if (first) setTimeout(() => { if (document.body.contains(first)) tip(first); }, 1000);
  }

  window.crmFernly = { tip, money, upcomingBills, pipelineStages };
  if (typeof window.render === 'function') {
    const previous = window.render;
    window.render = function () { const out = previous.apply(this, arguments); try { countUp(); } catch (_) {} return out; };
  }
})();
