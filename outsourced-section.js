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

  function pageHtml() {
    return pageHeader('Outsourced services.', '', 'Provider costs, your commission and bills still to pay. Internal only; never shown to clients.')
      + `<section class="panel outsourcing-report outsourced-report">${report.reportHtml(report.buildRows(db, totals))}</section>`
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
