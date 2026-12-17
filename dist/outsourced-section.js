'use strict';

/*
 * Outsourced section: own sidebar view with the commission report (moved from
 * Accounts), a per-provider summary per currency, and open provider bills with
 * the existing Mark paid action. Pattern: contracts.js (own view, sidebar
 * button, mobile More entry). No rule changes; reuses the engine and report.
 */
(function () {
  if (window.__outsourcedSectionInstalled) return;
  const engine = window.crmOutsourcing;
  const report = window.crmOutsourcingReport;
  if (!engine || typeof engine.providerSummary !== 'function' || !report || typeof report.reportHtml !== 'function') {
    console.error('Outsourced section disabled: outsourcing modules are missing.');
    return;
  }
  window.__outsourcedSectionInstalled = true;
  const VIEW = 'Outsourced';
  const guarded = fn => function () {
    try { return fn.apply(this, arguments); } catch (error) { console.error('Outsourced section error', error); }
  };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function summaryHtml(rows) {
    if (!rows.length) return '<p class="sub">No provider bills yet. Bills appear here once a client pays an invoice that has outsourced lines.</p>';
    const body = rows.map(r => `<tr>
        <td data-label="Provider">${esc(r.provider)}</td>
        <td data-label="Currency">${esc(r.currency)}</td>
        <td data-label="Total cost" class="num">${esc(report.money(r.cost, r.currency))}</td>
        <td data-label="Paid" class="num">${esc(report.money(r.paid, r.currency))}</td>
        <td data-label="Still due" class="num">${esc(report.money(r.due, r.currency))}</td>
      </tr>`).join('');
    return `<div class="outsourcing-report-scroll"><table class="outsourcing-report-table outsourced-summary-table">
        <thead><tr><th>Provider</th><th>Currency</th><th>Total cost</th><th>Paid</th><th>Still due</th></tr></thead>
        <tbody>${body}</tbody></table></div>`;
  }

  function openBillsHtml(state) {
    const bills = ((state && state.vendorBills) || [])
      .filter(b => b && b.category === 'Outsourced services' && b.status !== 'Paid')
      .slice().sort((a, b) => String(a.due || '').localeCompare(String(b.due || '')));
    if (!bills.length) return '<p class="sub">No open provider bills.</p>';
    return bills.map(b => `<div class="finance-bill-row outsourced-bill-row">
        <div><b>${esc(b.vendor)}</b><small>${b.sourceInvoiceNumber ? esc(b.sourceInvoiceNumber) + ' · ' : ''}Due ${esc(b.due || 'not set')}</small></div>
        <b>${esc(report.money(b.amount, b.currency))}</b>
        <div class="actions"><button type="button" class="smallbtn" onclick="markVendorBillPaid('${esc(b.id)}')">Mark paid</button></div>
      </div>`).join('');
  }

  // Payment terms per provider (db.providerTerms = [{ key, advancePercent }]). No entry = the
  // provider is owed the share the client has paid. An entry = advancePercent once the client pays
  // anything, the rest once a line is ticked "Work delivered" and the client has paid in full.
  function termsHtml(state) {
    const providers = typeof engine.knownProviders === 'function' ? engine.knownProviders(state) : [];
    if (!providers.length) return '<p class="sub">No providers yet. Tick “Outsourced” on a document line to add one.</p>';
    const rows = providers.map(p => {
      const advance = p.advancePercent !== null;
      return `<div class="provider-terms-row">
        <div class="provider-terms-name"><b>${esc(p.name)}</b><small>${advance ? `${esc(p.advancePercent)}% advance once the client pays, balance on delivery once the client has paid in full` : 'Owed the share the client has paid'}</small></div>
        <label class="outsourcing-field"><span>Terms</span><select id="pt-mode-${esc(p.key)}" aria-label="Payment terms for ${esc(p.name)}">
          <option value="payments"${advance ? '' : ' selected'}>Follows client payments</option>
          <option value="advance"${advance ? ' selected' : ''}>Advance, balance on delivery</option></select></label>
        <label class="outsourcing-field"><span>Advance %</span><input type="number" id="pt-pct-${esc(p.key)}" min="1" max="99" step="1" inputmode="numeric" value="${advance ? esc(p.advancePercent) : ''}" aria-label="Advance percent for ${esc(p.name)}"></label>
        <div class="actions"><button type="button" class="smallbtn" onclick="saveProviderTerms('${esc(p.key)}')">Save</button></div>
      </div>`;
    }).join('');
    return `<p class="sub">Choose how each provider is paid. Changes update open provider bills.</p>${rows}`;
  }

  window.saveProviderTerms = guarded(function (key) {
    const provider = (typeof engine.knownProviders === 'function' ? engine.knownProviders(db) : []).find(p => p.key === key);
    const mode = document.getElementById(`pt-mode-${key}`);
    const pctInput = document.getElementById(`pt-pct-${key}`);
    if (!provider || !mode) return;
    const name = provider.name || key;
    const advance = mode.value === 'advance';
    const pct = Number(String((pctInput && pctInput.value) ?? '').trim());
    if (advance && !(Number.isFinite(pct) && pct >= 1 && pct <= 99)) { if (typeof toast === 'function') toast('Enter an advance between 1 and 99%.'); return; }
    commitChange(() => {
      const list = Array.isArray(db.providerTerms) ? db.providerTerms.filter(t => t && t.key !== key) : [];
      if (advance) list.push({ key, advancePercent: pct });
      db.providerTerms = list;
    }, `Payment terms saved for ${name}: ${advance ? `${pct}% advance, balance on delivery` : 'follows client payments'}`);
  });

  function pageHtml() {
    return pageHeader('Outsourced services.', '', 'Provider costs, your commission and bills still to pay. Internal only; never shown to clients.')
      + `<section class="panel outsourcing-report outsourced-report">${report.reportHtml(report.buildRows(db, totals))}${typeof report.pipelineHtml === 'function' ? report.pipelineHtml(report.pipelineRows(db)) : ''}</section>`
      // With the Vendors section loaded, terms are set on each vendor; this panel only points there.
      + (window.crmVendorUi
        ? `<section class="panel outsourced-terms"><div class="panel-head"><h3>Provider payment terms</h3></div><p class="sub">Set on each vendor (advance %, balance on delivery). <button type="button" class="linklike" onclick="nav('Vendors')">Open Vendors &rarr;</button></p></section>`
        : `<section class="panel outsourced-terms"><div class="panel-head"><h3>Provider payment terms</h3></div>${termsHtml(db)}</section>`)
      + `<section class="panel outsourced-summary"><div class="panel-head"><h3>Provider summary</h3></div>${summaryHtml(engine.providerSummary(db))}</section>`
      + `<section class="panel outsourced-open-bills"><div class="panel-head"><h3>Open provider bills</h3></div>${openBillsHtml(db)}</section>`;
  }

  function addNavButton() {
    const nav = document.getElementById('nav');
    if (!nav || nav.querySelector('[title="' + VIEW + '"]')) return;
    const button = document.createElement('button');
    button.title = VIEW;
    button.className = view === VIEW ? 'active' : '';
    button.innerHTML = '<span class="nav-icon">&#8599;</span><span class="nav-label">' + VIEW + '</span>';
    button.onclick = () => nav_(VIEW);
    const anchor = nav.querySelector('[title="Accounts"]');
    if (anchor && typeof anchor.after === 'function') anchor.after(button);
    else nav.append(button);
  }
  const nav_ = name => window.nav(name);

  try {
    if (Array.isArray(HORIZONTAL_MORE_SECTIONS) && !HORIZONTAL_MORE_SECTIONS.includes(VIEW)) HORIZONTAL_MORE_SECTIONS.push(VIEW);
    if (Array.isArray(HORIZONTAL_MORE_GROUPS) && HORIZONTAL_MORE_GROUPS[1] && !HORIZONTAL_MORE_GROUPS[1].items.includes(VIEW)) HORIZONTAL_MORE_GROUPS[1].items.push(VIEW);
  } catch (error) { console.error('Outsourced More entry failed', error); }

  const afterRender = guarded(function () {
    if (view === VIEW && !draft) {
      const app = document.getElementById('app');
      if (app) app.innerHTML = pageHtml();
    }
    addNavButton();
  });

  if (typeof window.render === 'function') {
    const renderBeforeOutsourced = window.render;
    window.render = function () {
      const result = renderBeforeOutsourced.apply(this, arguments);
      afterRender();
      return result;
    };
  }
})();
