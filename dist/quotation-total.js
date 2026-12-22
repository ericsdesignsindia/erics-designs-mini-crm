'use strict';
// Optional total on a quotation (2026-12-22).
// Quotations are price lists: each service has its own price and no total is printed. Ticking
// "Show total" on a quotation (doc.showTotal) adds a total to the editor, list, PDF and Word file.
// The total uses the number in each service's Price box, never the display-price text.
(function (root) {
  const n = value => Number(value) || 0;
  const round2 = value => Math.round((value + Number.EPSILON) * 100) / 100;

  function summary(doc) {
    const items = (doc && doc.items) || [];
    const subtotal = round2(items.reduce((sum, i) => sum + round2(n(i.qty ?? 1) * n(i.rate)), 0));
    const discount = round2(subtotal * n(doc && doc.discount) / 100);
    const tax = round2((subtotal - discount) * n(doc && doc.tax) / 100);
    const total = round2(subtotal - discount + tax);
    const unpriced = items.filter(i => !(n(i.rate) > 0)).map(i => i.name || 'Unnamed service');
    const rows = [];
    if (discount || tax) rows.push({ label: 'Subtotal', value: subtotal });
    if (discount) rows.push({ label: 'Discount', value: -discount });
    if (tax) rows.push({ label: 'GST / tax (' + n(doc.tax) + '%)', value: tax });
    rows.push({ label: unpriced.length ? 'TOTAL (priced services only)' : 'TOTAL', value: total, strong: true });
    return { show: !!doc && doc.type === 'Quotation' && doc.showTotal === true && total > 0, total, unpriced, rows };
  }

  if (typeof module === 'object' && module.exports) { module.exports = { summary }; return; }
  if (!root || root.crmQuotationTotal) return;

  const rowsHtml = doc => summary(doc).rows.map(r => `<div class="totalrow${r.strong ? ' big' : ''}"><span>${esc(r.label)}</span><span>${fmt(doc, r.value)}</span></div>`).join('');

  function boxHtml() {
    if (!draft || draft.type !== 'Quotation' || !draft.showTotal) return '';
    const s = summary(draft);
    const left = s.unpriced.length
      ? `<p class="hint">Not in the total, because Price is 0: ${s.unpriced.map(esc).join(', ')}.</p>` : '';
    return (s.total > 0 ? rowsHtml(draft) : '<p class="hint">Add a number in Price to show a total.</p>') + left;
  }
  function refresh() {
    const box = document.getElementById('quotationTotalBox');
    if (box) box.innerHTML = boxHtml();
  }
  function toggle(on) {
    if (!draft || draft.type !== 'Quotation') return;
    draft.showTotal = !!on;
    refresh();
  }
  root.crmQuotationTotal = { summary, toggle, refresh };

  const baseEditor = editor;
  editor = function () {
    const html = baseEditor.apply(this, arguments);
    if (!draft || draft.type !== 'Quotation') return html;
    const start = html.indexOf('<section class="panel summary">');
    const end = start < 0 ? -1 : html.indexOf('</section>', start);
    if (end < 0) return html;
    const panel = `<section class="panel summary"><div class="eyebrow">QUOTATION FORMAT</div><h2>Price presentation</h2><p class="sub">Each service is shown with its own price.</p><label class="quotation-total-tick"><input type="checkbox" ${draft.showTotal ? 'checked ' : ''}onchange="crmQuotationTotal.toggle(this.checked)"> Show total on this quotation</label><div id="quotationTotalBox">${boxHtml()}</div>`;
    return html.slice(0, start) + panel + html.slice(end);
  };

  const baseRefreshItems = refreshItems;
  refreshItems = function () { const result = baseRefreshItems.apply(this, arguments); refresh(); return result; };
  // The line's own handler has already updated the draft by the time the event bubbles here.
  document.addEventListener('input', event => {
    if (event.target && event.target.closest && event.target.closest('.quotation-lineitem')) refresh();
  });

  const baseDocumentHTML = documentHTML;
  documentHTML = function (doc) {
    const html = baseDocumentHTML.apply(this, arguments);
    return summary(doc).show ? html.replace('<div class="reference-tailored">', () => `<div class="doctotals">${rowsHtml(doc)}</div><div class="reference-tailored">`) : html;
  };
})(typeof window !== 'undefined' ? window : null);
