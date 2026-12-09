// Monthly retainers: screens and automatic invoices (2026-12-02).
// Rules live in retainers-engine.js. Retainers are stored in db.retainers.
// Each billing date creates a final (Sent) invoice for the month that starts.
// CRM globals (db, view, draft, recordDraft, selectedClient, today, fmt, uid) are
// top-level let/const, so they are used bare here, not through window.
(function () {
  'use strict';
  if (window.__retainersInstalled || !window.crmRetainers) return;
  window.__retainersInstalled = true;
  const R = window.crmRetainers;
  const VIEW = 'Retainers';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (v, cur) => (cur === 'AED' ? 'AED ' : '₹') + (Number(v) || 0).toLocaleString(cur === 'AED' ? 'en-AE' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const list = () => (Array.isArray(db.retainers) ? db.retainers : []);
  const clientOf = r => (db.clients || []).find(c => c.id === r.clientId);
  const STATUS = { active: 'Active', paused: 'Paused', stopped: 'Stopped', ended: 'Finished' };

  // ----- automatic invoices -----

  let running = false;
  function generateDue(opts) {
    if (running) return 0;
    if (typeof db === 'undefined' || !db || !Array.isArray(db.retainers) || !db.retainers.length) return 0;
    // Never change data under an open editor; try again on the next check.
    if ((typeof draft !== 'undefined' && draft) || (typeof recordDraft !== 'undefined' && recordDraft)) return 0;
    const now = today();
    const existing = new Set((db.documents || []).map(d => d.id));
    const work = [];
    db.retainers.forEach(r => {
      const client = clientOf(r);
      if (!client || R.validate(r)) return;
      R.duePeriods(r, now, existing).forEach(p => work.push({ r, p, client }));
    });
    if (!work.length) return 0;
    running = true;
    let created = [];
    try {
      commitChange(() => {
        created = [];
        work.sort((a, b) => a.p.date.localeCompare(b.p.date)).forEach(({ r, p, client }) => {
          const invoice = R.buildInvoice(r, p, { number: nextNumber('Invoice'), client, settings: db.settings || {} });
          db.documents.unshift(invoice);
          r.generated = r.generated || {};
          r.generated[p.key] = invoice.id;
          created.push(invoice);
          if (R.progress(r, now).finished) r.status = 'ended';
        });
      }, `Created ${work.length} retainer invoice${work.length === 1 ? '' : 's'}`);
    } finally { running = false; }
    if (created.length && !(opts && opts.quiet)) toast(`Created ${created.length} retainer invoice${created.length === 1 ? '' : 's'}: ${created.map(i => i.number).join(', ')}.`);
    return created.length;
  }

  // Run when cloud data arrives, then every 30 minutes while the CRM is open.
  document.addEventListener('erp-workspace-loaded', () => setTimeout(() => generateDue(), 1500));
  setInterval(() => { if (!document.hidden) generateDue(); }, 30 * 60 * 1000);

  // ----- add / edit form -----

  function lineRow(it, i) {
    return `<div class="retainer-line" data-line="${i}">
      <label>Service<input class="ret-name" value="${esc(it.name || '')}" placeholder="e.g. SEO" aria-label="Service ${i + 1}"></label>
      <label>Monthly amount<input class="ret-amount" type="number" min="0" step="0.01" value="${esc(it.amount || '')}" aria-label="Monthly amount ${i + 1}"></label>
      <label class="full">Description (optional)<input class="ret-desc" value="${esc(it.description || '')}" placeholder="What is included each month" aria-label="Description ${i + 1}"></label>
    </div>`;
  }

  function open(id, clientId) {
    const found = list().find(r => r.id === id);
    const r = found ? JSON.parse(JSON.stringify(found)) : {
      id: uid(), clientId: clientId || '', title: '', status: 'active', startDate: today(), months: 12, dueDays: 7,
      tax: Number((db.settings || {}).tax) || 0, currency: 'INR', items: [{ name: '', description: '', amount: '' }], generated: {}, created: new Date().toISOString()
    };
    recordDraft = r;
    const started = Object.keys(r.generated || {}).length > 0;
    const clients = (db.clients || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
    modal(found ? 'Edit retainer' : 'New monthly retainer', `
      <label>Client<select id="ret-client" ${started ? 'disabled' : ''}>${clients.map(c => `<option value="${esc(c.id)}"${c.id === r.clientId ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <label>Name (optional)<input id="ret-title" value="${esc(r.title)}" placeholder="e.g. Digital marketing retainer"></label>
      <div class="full" id="ret-lines">${(r.items.length ? r.items : [{}]).map(lineRow).join('')}</div>
      <div class="full"><button type="button" class="linklike" onclick="crmRetainerUi.addLine()">+ Add another service</button></div>
      <label>First billing date<input id="ret-start" type="date" value="${esc(r.startDate)}" ${started ? 'disabled' : ''} required></label>
      <label>Duration (months)<input id="ret-months" type="number" min="1" max="120" step="1" value="${esc(r.months == null ? '' : r.months)}" placeholder="Blank = until stopped"></label>
      <label>Currency<select id="ret-currency"><option${r.currency !== 'AED' ? ' selected' : ''}>INR</option><option${r.currency === 'AED' ? ' selected' : ''}>AED</option></select></label>
      <label>GST / tax %<input id="ret-tax" type="number" min="0" max="100" step="0.01" value="${esc(r.tax)}"></label>
      <label>Payment due (days after invoice)<input id="ret-due" type="number" min="0" max="120" step="1" value="${esc(r.dueDays)}"></label>
      <p class="sub full" id="ret-preview"></p>
      <p class="sub full">Each month an invoice is created on the billing date for the month that starts (in advance), ready to send. ${started ? 'Changes apply to the next invoices; invoices already created stay as they are.' : ''}</p>`,
      () => save(r.id, !found));
    document.getElementById('recordForm').addEventListener('input', preview);
    preview();
  }

  function addLine() {
    const box = document.getElementById('ret-lines');
    if (box) box.insertAdjacentHTML('beforeend', lineRow({}, box.children.length));
  }

  function readForm(base) {
    const val = id => (document.getElementById(id) || {}).value;
    const items = Array.from(document.querySelectorAll('#ret-lines .retainer-line')).map(row => ({
      name: row.querySelector('.ret-name').value.trim(),
      description: row.querySelector('.ret-desc').value.trim(),
      amount: Math.round((Number(row.querySelector('.ret-amount').value) || 0) * 100) / 100
    })).filter(it => it.name || it.amount);
    const months = String(val('ret-months') || '').trim();
    return {
      ...base,
      clientId: val('ret-client') || base.clientId,
      title: String(val('ret-title') || '').trim(),
      items,
      startDate: val('ret-start') || base.startDate,
      months: months === '' ? null : Number(months),
      currency: val('ret-currency') === 'AED' ? 'AED' : 'INR',
      tax: Number(val('ret-tax')) || 0,
      dueDays: Number(val('ret-due')) || 0
    };
  }

  function preview() {
    const box = document.getElementById('ret-preview');
    if (!box || !recordDraft) return;
    const r = readForm(recordDraft);
    const err = R.validate(r);
    if (err) { box.textContent = ''; return; }
    const total = R.monthlyTotal(r);
    const withTax = total * (1 + (Number(r.tax) || 0) / 100);
    const p = R.progress(r, today());
    const past = R.duePeriods({ ...r, generated: r.generated || {} }, today(), new Set((db.documents || []).map(d => d.id))).length;
    box.innerHTML = `Monthly: <b>${esc(money(total, r.currency))}</b>${r.tax ? ` + ${esc(r.tax)}% tax = <b>${esc(money(withTax, r.currency))}</b>` : ''}.`
      + (r.months ? ` ${esc(r.months)} invoices, last one for ${esc(R.period(r, r.months - 1).label)}.` : ' Bills every month until you stop it.')
      + (past ? ` <b>${past} invoice${past === 1 ? '' : 's'} will be created as soon as you save</b> (billing dates already passed).` : '');
  }

  function save(id, isNew) {
    const error = document.getElementById('recordError');
    const base = recordDraft || list().find(r => r.id === id);
    const r = readForm(base);
    const problem = R.validate(r);
    if (problem) { if (error) error.textContent = problem; return; }
    const past = R.duePeriods(r, today(), new Set((db.documents || []).map(d => d.id)));
    if (past.length && !confirm(`Saving creates ${past.length} invoice${past.length === 1 ? '' : 's'} now, for ${past[0].label}${past.length > 1 ? ' to ' + past[past.length - 1].label : ''}, because those billing dates have passed. Continue?`)) return;
    if (r.status === 'ended' && !R.progress(r, today()).finished) r.status = 'active';
    const client = clientOf(r);
    if (commitChange(() => {
      db.retainers = Array.isArray(db.retainers) ? db.retainers : [];
      const at = db.retainers.findIndex(x => x.id === r.id);
      if (at >= 0) db.retainers.splice(at, 1, r); else db.retainers.push(r);
    }, `${isNew ? 'Added' : 'Updated'} retainer for ${client ? client.name : 'client'}`)) {
      closeSaved();
      toast(isNew ? 'Retainer saved.' : 'Retainer updated.');
      generateDue();
    }
  }

  function setStatus(id, status) {
    const r = list().find(x => x.id === id);
    if (!r) return;
    const client = clientOf(r);
    const name = client ? client.name : 'this client';
    if (status === 'stopped' && !confirm(`Stop the retainer for ${name}? No more invoices will be created. Invoices already created stay.`)) return;
    let skip = [];
    if (status === 'active' && r.status === 'paused') {
      skip = R.duePeriods({ ...r, status: 'active' }, today(), new Set((db.documents || []).map(d => d.id)));
      if (skip.length && confirm(`While paused, ${skip.length} billing date${skip.length === 1 ? '' : 's'} passed (${skip.map(p => p.label).join(', ')}). Bill those months too? Choose Cancel to skip them.`)) skip = [];
    }
    if (commitChange(() => {
      r.status = status;
      if (status === 'stopped') r.stoppedOn = today();
      if (skip.length) { r.generated = r.generated || {}; skip.forEach(p => { r.generated[p.key] = 'skipped'; }); }
    }, `Retainer for ${name}: ${STATUS[status]}`)) {
      toast(`Retainer ${STATUS[status].toLowerCase()}.`);
      if (status === 'active') generateDue();
    }
  }

  // ----- lists -----

  function rowsHtml(items, showClient) {
    const now = today();
    return items.map(r => {
      const client = clientOf(r);
      const p = R.progress(r, now);
      const billed = Object.values(r.generated || {}).filter(v => v !== 'skipped');
      const lastId = billed[billed.length - 1];
      const last = lastId && (db.documents || []).find(d => d.id === lastId);
      const actions = [
        `<button type="button" class="smallbtn" onclick="crmRetainerUi.open('${esc(r.id)}')">Edit</button>`,
        r.status === 'active' ? `<button type="button" class="smallbtn" onclick="crmRetainerUi.setStatus('${esc(r.id)}','paused')">Pause</button>` : '',
        r.status === 'paused' ? `<button type="button" class="smallbtn" onclick="crmRetainerUi.setStatus('${esc(r.id)}','active')">Resume</button>` : '',
        r.status === 'active' || r.status === 'paused' ? `<button type="button" class="smallbtn" onclick="crmRetainerUi.setStatus('${esc(r.id)}','stopped')">Stop</button>` : ''
      ].join('');
      return `<tr class="retainer-row is-${esc(r.status)}">
        ${showClient ? `<td data-label="Client">${esc(client ? client.name : 'Missing client')}</td>` : ''}
        <td data-label="Retainer">${esc(r.title || (r.items || []).map(i => i.name).join(', '))}</td>
        <td data-label="Monthly" class="num">${esc(money(R.monthlyTotal(r), r.currency))}${r.tax ? `<small> + ${esc(r.tax)}% tax</small>` : ''}</td>
        <td data-label="Next invoice">${p.next && r.status === 'active' ? esc(p.next.date) : '—'}</td>
        <td data-label="Billed">${billed.length}${p.total ? ' of ' + p.total : ''}${last ? ` <small>(last ${esc(last.number)})</small>` : ''}</td>
        <td data-label="Ends">${p.endDate ? esc(p.endDate) : 'Until stopped'}</td>
        <td data-label="Status"><span class="ledger-tag is-${esc(r.status)}">${esc(STATUS[r.status] || r.status)}</span></td>
        <td data-label="" class="retainer-actions">${actions}</td>
      </tr>`;
    }).join('');
  }

  function tableHtml(items, showClient) {
    if (!items.length) return '<p class="sub">No retainers yet.</p>';
    return `<div class="outsourcing-report-scroll"><table class="outsourcing-report-table ledger-table retainer-table"><thead><tr>${showClient ? '<th>Client</th>' : ''}<th>Retainer</th><th>Monthly</th><th>Next invoice</th><th>Billed</th><th>Ends</th><th>Status</th><th></th></tr></thead><tbody>${rowsHtml(items, showClient)}</tbody></table></div>`;
  }

  function pageHtml() {
    const items = list().slice().sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || String((clientOf(a) || {}).name).localeCompare(String((clientOf(b) || {}).name)));
    const mrr = {};
    items.filter(r => r.status === 'active').forEach(r => { mrr[r.currency] = (mrr[r.currency] || 0) + R.monthlyTotal(r); });
    const totals = Object.keys(mrr).length
      ? `<div class="ledger-totals-grid">${Object.entries(mrr).map(([c, v]) => `<div class="ledger-total"><b>${esc(c)}</b><span>Active retainers bring in ${esc(money(v, c))} a month (before tax)</span></div>`).join('')}</div>`
      : '';
    return pageHeader('Monthly retainers.', '<button type="button" class="primary" onclick="crmRetainerUi.open()">+ New retainer</button>', 'Clients billed every month. Each invoice is created on its billing date for the month ahead.')
      + `<section class="panel retainers-page">${totals}${tableHtml(items, true)}</section>`;
  }

  function clientPanel(clientId) {
    const items = list().filter(r => r.clientId === clientId);
    return `<div class="panel-head"><h3>Retainers</h3><button type="button" class="smallbtn" onclick="crmRetainerUi.open('', '${esc(clientId)}')">+ Add retainer</button></div>${tableHtml(items, false)}`;
  }

  // ----- wiring -----

  function addNavButton() {
    const nav = document.getElementById('nav');
    if (!nav || nav.querySelector('[title="' + VIEW + '"]')) return;
    const button = document.createElement('button');
    button.title = VIEW;
    button.className = view === VIEW ? 'active' : '';
    button.innerHTML = '<span class="nav-icon">&#8635;</span><span class="nav-label">' + VIEW + '</span>';
    button.onclick = () => window.nav(VIEW);
    const anchor = nav.querySelector('[title="Ledger"]') || nav.querySelector('[title="Accounts"]');
    if (anchor && typeof anchor.after === 'function') anchor.after(button); else nav.append(button);
  }
  try {
    if (Array.isArray(HORIZONTAL_MORE_SECTIONS) && !HORIZONTAL_MORE_SECTIONS.includes(VIEW)) HORIZONTAL_MORE_SECTIONS.push(VIEW);
    if (Array.isArray(HORIZONTAL_MORE_GROUPS) && HORIZONTAL_MORE_GROUPS[1] && !HORIZONTAL_MORE_GROUPS[1].items.includes(VIEW)) HORIZONTAL_MORE_GROUPS[1].items.push(VIEW);
  } catch (error) { console.error('Retainers More entry failed', error); }

  function afterRender() {
    try {
      const app = document.getElementById('app');
      if (app && view === VIEW && !draft) app.innerHTML = pageHtml();
      else if (app && view === 'Clients' && selectedClient && !draft) {
        let section = document.getElementById('clientRetainers');
        if (!section) { section = document.createElement('section'); section.className = 'panel client-retainers'; section.id = 'clientRetainers'; }
        section.innerHTML = clientPanel(selectedClient);
        const ledger = document.getElementById('clientLedger');
        if (ledger && ledger.parentNode === app) app.insertBefore(section, ledger); else app.appendChild(section);
      }
      addNavButton();
    } catch (error) { console.error('Retainers render error', error); }
  }

  window.crmRetainerUi = { open, addLine, setStatus, generateDue };
  if (typeof window.render === 'function') {
    const previous = window.render;
    window.render = function () { const out = previous.apply(this, arguments); afterRender(); return out; };
  }
})();
