'use strict';
// Minimal Excel (.xlsx) writer for ledger exports (2026-11-28). No dependencies:
// it builds the SpreadsheetML parts and packs them with the zip writer from
// docx-engine.js. Text uses inline strings; numbers stay real numbers so the
// accountant can sum and filter them in Excel.
(function (root) {
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  // Characters XML 1.0 does not allow; a stray one makes Excel refuse the file.
  const cleanText = v => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
  const esc = v => cleanText(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function columnName(index) {
    let n = index + 1, name = '';
    while (n > 0) { const r = (n - 1) % 26; name = String.fromCharCode(65 + r) + name; n = Math.floor((n - 1) / 26); }
    return name;
  }

  // Styles: 0 normal, 1 bold header, 2 money (#,##0.00), 3 bold money, 4 bold text.
  const STYLES = XML_HEAD + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>'
    + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
    + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EDF5"/><bgColor indexed="64"/></patternFill></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="5">'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
    + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    + '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>'
    + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
    + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  // A cell is a string, a number, null, or { v, money: true, bold: true }.
  function cellXml(value, ref, isHeader) {
    const cell = value && typeof value === 'object' ? value : { v: value };
    if (cell.v == null || cell.v === '') return '';
    if (typeof cell.v === 'number' && Number.isFinite(cell.v)) {
      const style = cell.money ? (cell.bold ? 3 : 2) : (cell.bold ? 4 : 0);
      return `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${cell.v}</v></c>`;
    }
    const style = isHeader ? 1 : cell.bold ? 4 : 0;
    return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
  }

  function sheetXml(sheet) {
    const rows = sheet.rows || [];
    const widths = sheet.widths || [];
    const cols = widths.length ? '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>' : '';
    const body = rows.map((row, r) => {
      const cells = (row || []).map((v, c) => cellXml(v, columnName(c) + (r + 1), sheet.headerRow === r)).join('');
      return `<row r="${r + 1}">${cells}</row>`;
    }).join('');
    const freeze = sheet.headerRow != null
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.headerRow + 1}" topLeftCell="A${sheet.headerRow + 2}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : '';
    return XML_HEAD + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${freeze}${cols}<sheetData>${body}</sheetData></worksheet>`;
  }

  // Excel sheet names: max 31 chars, no []:*?/\
  const sheetName = (name, i) => (cleanText(name).replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet' + (i + 1));

  // sheets: [{ name, rows, widths?, headerRow? }] -> Uint8Array (.xlsx)
  function workbook(sheets, zip) {
    const list = sheets && sheets.length ? sheets : [{ name: 'Sheet1', rows: [] }];
    const files = [
      { name: '[Content_Types].xml', data: XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
        + '</Types>' },
      { name: '_rels/.rels', data: XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: XML_HEAD + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
        + list.map((s, i) => `<sheet name="${esc(sheetName(s.name, i))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
        + `<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: STYLES }
    ].concat(list.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })));
    return zip(files);
  }

  const money = v => ({ v: Math.round((Number(v) || 0) * 100) / 100, money: true });
  const AGING = [['current', 'Not yet due'], ['d1_30', '1-30 days'], ['d31_60', '31-60 days'], ['d61_90', '61-90 days'], ['d90_plus', '90+ days']];

  // Ledger overview -> one sheet with one row per client per currency, then totals per currency.
  function overviewSheet(overview, today) {
    const head = ['Client', 'Currency', 'Invoiced', 'Paid', 'TDS & adjustments', 'Outstanding', 'Overdue', 'Days overdue', 'Last payment'].concat(AGING.map(a => a[1]));
    const rows = [[`Client ledger as of ${today || ''}`], [], head];
    (overview.rows || []).forEach(r => rows.push([
      r.name, r.currency, money(r.invoiced), money(r.paid), money(r.adjusted), money(r.outstanding), money(r.overdue),
      r.oldestOverdueDays || null, r.lastPayment || ''
    ].concat(AGING.map(([k]) => money(r.aging && r.aging[k])))));
    ['INR', 'AED'].forEach(c => {
      const t = overview.totals && overview.totals[c];
      if (!t) return;
      const bold = v => ({ ...money(v), bold: true });
      rows.push([{ v: 'Total', bold: true }, c, bold(t.invoiced), bold(t.paid), bold(t.adjusted), bold(t.outstanding), bold(t.overdue), null, '']
        .concat(AGING.map(([k]) => bold(t.aging && t.aging[k]))));
    });
    return { name: 'Ledger overview', rows, headerRow: 2, widths: [32, 9, 14, 14, 16, 14, 14, 12, 13, 13, 12, 12, 12, 12] };
  }

  // One client statement -> one sheet. Credit balances stay negative numbers so formulas work;
  // a Cr/Dr column says which side the balance is on.
  function statementSheet(statement, opts) {
    const o = opts || {};
    const cur = statement.currency;
    const rows = [[`Statement of account · ${o.clientName || ''} · ${cur}`], [`Period: ${o.from || 'start'} to ${o.to || o.today || ''}`], [],
      ['Date', 'Document', 'Details', 'Charged', 'Paid / credit', 'Balance', 'Cr/Dr', 'Days overdue']];
    const side = v => (Number(v) < -0.005 ? 'Cr' : Number(v) > 0.005 ? 'Dr' : '');
    rows.push(['', '', 'Opening balance', null, null, money(statement.opening), side(statement.opening), null]);
    (statement.rows || []).forEach(r => rows.push([
      r.date, r.number, r.details, r.charged ? money(r.charged) : null, (r.paid || r.adjusted) ? money(r.paid || r.adjusted) : null,
      money(r.balance), side(r.balance), r.daysOverdue || null
    ]));
    const t = statement.totals || {};
    rows.push([]);
    rows.push(['', '', { v: 'Total charged', bold: true }, { ...money(t.charged), bold: true }]);
    rows.push(['', '', { v: 'Total paid', bold: true }, null, { ...money(t.paid), bold: true }]);
    if (Number(t.adjusted) > 0) rows.push(['', '', { v: 'TDS & adjustments', bold: true }, null, { ...money(t.adjusted), bold: true }]);
    rows.push(['', '', { v: 'Balance', bold: true }, null, null, { ...money(t.balance), bold: true }, side(t.balance)]);
    if (statement.overdue && statement.overdue.amount > 0) rows.push(['', '', `Overdue as of ${o.today || ''}`, null, null, money(statement.overdue.amount), '', statement.overdue.days || null]);
    return { name: `${cur} statement`, rows, headerRow: 3, widths: [12, 12, 46, 14, 14, 14, 7, 12] };
  }

  const api = { workbook, overviewSheet, statementSheet, columnName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmXlsx = api;
})(typeof window !== 'undefined' ? window : globalThis);
