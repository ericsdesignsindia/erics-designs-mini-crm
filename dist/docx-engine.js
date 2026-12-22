'use strict';

/*
 * Word (.docx) engine. Pure, dependency-free, UMD (window.crmDocx in the browser).
 * Builds minimal WordprocessingML packages in a stored (uncompressed) ZIP so the
 * owner can open and edit client documents in Microsoft Word.
 *
 * Content mirrors the LIVE PDFs: pdf-engine.js buildPdf for Quotation / Proforma / Invoice / Receipt
 * (it replaces crm.js createNativeDocumentPdf at runtime; totals are computed as buildPdf does, so
 * totalsFn is accepted but unused) and statement-pdf.js for the statement. Documents use a serif
 * (Times New Roman), the statement keeps the letterhead look. Client-facing only: line items read
 * name, description, qty, rate, rateText and proformaAmount only (no provider, cost, commission,
 * internal notes, staff names); statement rows never print row.note. The payment QR is not embedded.
 *
 *   zip(files)                                  -> Uint8Array
 *   documentDocx(record, type, {totalsFn, statusFn, profile, logo}) -> Uint8Array
 *   statementDocx(statement, {business, client, logo, profile, from, to, today}) -> Uint8Array
 *   logo = { bytes: Uint8Array, type: 'png' | 'jpeg', widthPx, heightPx }
 */
(function (root) {
  const num = v => Number(v) || 0;
  let FONT = 'Calibri'; // set per build (synchronous, single package at a time)
  const utf8 = s => new TextEncoder().encode(s);

  // ---------- ZIP (stored) ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function zip(files) {
    const DOS_TIME = 0;
    const DOS_DATE = (1 << 5) | 1; // 1980-01-01
    const entries = (files || []).map(f => {
      const data = typeof f.data === 'string' ? utf8(f.data) : f.data;
      return { name: utf8(String(f.name)), data, crc: crc32(data), offset: 0 };
    });
    let size = 22;
    entries.forEach(e => { size += 30 + e.name.length + e.data.length + 46 + e.name.length; });
    const out = new Uint8Array(size);
    const view = new DataView(out.buffer);
    let p = 0;
    const u16 = v => { view.setUint16(p, v, true); p += 2; };
    const u32 = v => { view.setUint32(p, v >>> 0, true); p += 4; };
    const bytes = b => { out.set(b, p); p += b.length; };
    entries.forEach(e => {
      e.offset = p;
      u32(0x04034b50); u16(20); u16(0x0800); u16(0); u16(DOS_TIME); u16(DOS_DATE);
      u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length); u16(0);
      bytes(e.name); bytes(e.data);
    });
    const cdStart = p;
    entries.forEach(e => {
      u32(0x02014b50); u16(20); u16(20); u16(0x0800); u16(0); u16(DOS_TIME); u16(DOS_DATE);
      u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length); u16(0); u16(0);
      u16(0); u16(0); u32(0); u32(e.offset); bytes(e.name);
    });
    const cdSize = p - cdStart;
    u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length);
    u32(cdSize); u32(cdStart); u16(0);
    return out;
  }

  // ---------- XML helpers ----------
  // Keep only characters XML 1.0 allows: drops control characters and unpaired surrogates,
  // keeps valid pairs (emoji). Tabs become spaces; newlines survive for <w:br/>.
  function cleanText(value) {
    const s = String(value == null ? '' : value).replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
    let out = '';
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) { out += s[i] + s[i + 1]; i += 1; }
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        // unpaired low surrogate: drop
      } else if (c === 0xfffe || c === 0xffff || (c < 0x20 && c !== 0x0a)) {
        // not allowed in XML 1.0: drop
      } else out += s[i];
    }
    return out;
  }
  const esc = s => cleanText(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const hex = (v, fallback) => (/^#?[0-9a-f]{6}$/i.test(String(v || '').trim()) ? String(v).trim().replace('#', '').toUpperCase() : fallback);

  const INK = '101D30', MUTED = '586778', LINE = 'CDCFC7', WHITE = 'FFFFFF';
  const A4_W = 11906, A4_H = 16838;

  function run(t, o) {
    const x = o || {};
    const sz = Math.round((x.size || 9.5) * 2);
    const props = '<w:rFonts w:ascii="' + FONT + '" w:hAnsi="' + FONT + '" w:cs="' + FONT + '"/>'
      + (x.bold ? '<w:b/>' : '') + (x.italic ? '<w:i/>' : '')
      + '<w:color w:val="' + (x.color || INK) + '"/>'
      + '<w:sz w:val="' + sz + '"/><w:szCs w:val="' + sz + '"/>';
    const body = cleanText(t).split('\n').map((l, i) => (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + esc(l) + '</w:t>').join('');
    return '<w:r><w:rPr>' + props + '</w:rPr>' + body + '</w:r>';
  }
  function para(runs, o) {
    const x = o || {};
    let ppr = '';
    if (x.keepNext) ppr += '<w:keepNext/>';
    if (x.borderBottom) ppr += '<w:pBdr><w:bottom w:val="single" w:sz="' + (x.borderSize || 6) + '" w:space="1" w:color="' + x.borderBottom + '"/></w:pBdr>';
    ppr += '<w:spacing w:before="' + (x.before || 0) + '" w:after="' + (x.after == null ? 40 : x.after) + '"/>';
    if (x.indent) ppr += '<w:ind w:left="' + x.indent + '"/>';
    if (x.align) ppr += '<w:jc w:val="' + x.align + '"/>';
    return '<w:p><w:pPr>' + ppr + '</w:pPr>' + (runs || '') + '</w:p>';
  }
  const text = (t, o) => para(run(t, o), o);

  // c: { w, paras (xml), fill, bottom, valign }
  function cell(c) {
    let pr = '<w:tcW w:w="' + c.w + '" w:type="dxa"/>';
    if (c.bottom) pr += '<w:tcBorders><w:bottom w:val="single" w:sz="4" w:space="0" w:color="' + c.bottom + '"/></w:tcBorders>';
    if (c.fill) pr += '<w:shd w:val="clear" w:color="auto" w:fill="' + c.fill + '"/>';
    pr += '<w:tcMar><w:top w:w="60" w:type="dxa"/><w:left w:w="70" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tcMar>';
    pr += '<w:vAlign w:val="' + (c.valign || 'top') + '"/>';
    return '<w:tc><w:tcPr>' + pr + '</w:tcPr>' + (c.paras || para('')) + '</w:tc>';
  }
  function table(widths, rows) {
    const total = widths.reduce((a, b) => a + b, 0);
    const tblPr = '<w:tblStyle w:val="TableNormal"/><w:tblW w:w="' + total + '" w:type="dxa"/><w:tblLayout w:type="fixed"/>'
      + '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>';
    const grid = '<w:tblGrid>' + widths.map(w => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>';
    const trs = rows.map(r => '<w:tr><w:trPr><w:cantSplit/>' + (r.header ? '<w:tblHeader/>' : '') + '</w:trPr>' + r.cells.map(cell).join('') + '</w:tr>').join('');
    return '<w:tbl><w:tblPr>' + tblPr + '</w:tblPr>' + grid + trs + '</w:tbl>';
  }

  function logoXml(logo) {
    const w0 = num(logo.widthPx) || 300, h0 = num(logo.heightPx) || 100;
    const scale = Math.min(1, 260 / w0, 90 / h0);
    const cx = Math.round(w0 * scale * 9525), cy = Math.round(h0 * scale * 9525);
    return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/>'
      + '<wp:docPr id="1" name="Logo" descr="Logo"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
      + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>'
      + '<pic:nvPicPr><pic:cNvPr id="0" name="logo"/><pic:cNvPicPr/></pic:nvPicPr>'
      + '<pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
      + '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
      + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  }
  const hasLogo = logo => !!(logo && logo.bytes && logo.bytes.length);

  // ---------- package ----------
  function buildPackage(bodyXml, margin, logo) {
    const withLogo = hasLogo(logo);
    const ext = logo && logo.type === 'jpeg' ? 'jpeg' : 'png';
    const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
      + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
      + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
    const sect = '<w:sectPr><w:pgSz w:w="' + A4_W + '" w:h="' + A4_H + '"/>'
      + '<w:pgMar w:top="' + margin + '" w:right="' + margin + '" w:bottom="' + margin + '" w:left="' + margin + '" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>';
    const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const document = decl + '<w:document ' + ns + '><w:body>' + bodyXml + sect + '</w:body></w:document>';
    const styles = decl
      + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
      + '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="19"/><w:szCs w:val="19"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>'
      + '<w:pPrDefault><w:pPr><w:spacing w:after="40" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
      + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
      + '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>'
      + '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
      + '</w:styles>';
    const contentTypes = decl
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + (withLogo ? '<Default Extension="' + ext + '" ContentType="image/' + ext + '"/>' : '')
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
      + '</Types>';
    const rels = decl
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
    const docRels = decl
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      + (withLogo ? '<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.' + ext + '"/>' : '')
      + '</Relationships>';
    const files = [
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rels },
      { name: 'word/document.xml', data: document },
      { name: 'word/styles.xml', data: styles },
      { name: 'word/_rels/document.xml.rels', data: docRels }
    ];
    if (withLogo) files.push({ name: 'word/media/logo.' + ext, data: logo.bytes });
    return zip(files);
  }

  // ---------- shared layout pieces ----------
  function layout(profile) {
    const mm = Math.max(12, Math.min(26, num(profile && profile.margin) || 18));
    const margin = Math.round(mm * 56.7);
    return { margin, width: A4_W - margin * 2 };
  }
  const DEFAULT_PROFILE = { title: '', accentColor: '#be9d4e', tableColor: '#1f2b1b', margin: 18, footerNote: '', footerSubnote: '' };

  function twoCol(width, leftParas, rightParas, valign) {
    const half = Math.round(width / 2);
    return table([half, width - half], [{ cells: [{ w: half, paras: leftParas, valign }, { w: width - half, paras: rightParas, valign }] }]);
  }

  function headerBlock(width, o) {
    const left = hasLogo(o.logo) ? para(logoXml(o.logo), { after: 0 }) : text(o.businessName, { bold: true, size: 15, after: 0 });
    const right = o.titleLines.map((l, i) => text(l.text, { ...l, align: 'right', after: i === 0 ? 60 : 20 })).join('');
    return twoCol(width, left, right, 'center') + para('', { after: 60, borderBottom: o.gold });
  }

  function sectionHeading(label, gold, before) {
    return text(label, { bold: true, size: 8.5, color: gold, before: before == null ? 160 : before, after: 60, keepNext: true });
  }
  const softRule = () => para('', { after: 40, borderBottom: LINE, borderSize: 4 });

  function footerBlock(profile, business, gold) {
    const b = business || {};
    const parts = [para('', { after: 60, borderBottom: gold })];
    if (profile.footerNote) parts.push(text(profile.footerNote, { italic: true, size: 9, after: 20 }));
    if (profile.footerSubnote) parts.push(text(profile.footerSubnote, { size: 8, after: 80 }));
    parts.push(text(String(b.name || "Eric's Designs"), { bold: true, size: 8, after: 10 }));
    if (b.address) parts.push(text(b.address, { size: 7.5, color: MUTED, after: 10 }));
    const contact = [b.phone, b.email].filter(Boolean).join('  |  ');
    if (contact) parts.push(text(contact, { size: 7.5, color: MUTED, after: 10 }));
    const line = [b.name || "Eric's Designs", b.address, b.tagline].filter(Boolean).join(' · ');
    parts.push(text(line, { size: 7, color: '505050', align: 'center', before: 80, after: 0 }));
    return parts.join('');
  }

  function termsBlock(heading, raw, gold) {
    const terms = cleanText(raw || '').split('\n').map(s => s.trim()).filter(Boolean);
    if (!terms.length) return '';
    return sectionHeading(heading, gold, 200) + softRule()
      + terms.map(t => text('— ' + t.replace(/^[•-]\s*/, ''), { size: 8.5, color: MUTED, indent: 140, after: 40 })).join('');
  }

  function totalsTable(width, rows, gold, labelFrac) {
    const labelW = Math.round(width * (labelFrac || 0.32)), valueW = Math.round(width * 0.24), gap = width - labelW - valueW;
    return table([gap, labelW, valueW], rows.map(r => ({
      cells: [
        { w: gap, paras: para('', { after: 0 }) },
        { w: labelW, paras: text(r.label, { bold: r.strong, color: r.strong ? INK : MUTED, size: r.strong ? 10 : 9, after: 0 }), bottom: r.strong ? gold : null },
        { w: valueW, paras: text(r.value, { bold: r.strong, size: r.strong ? 10 : 9, align: 'right', after: 0 }), bottom: r.strong ? gold : null }
      ]
    })));
  }

  function dataTable(widths, headers, aligns, rows, tableColor) {
    const hdr = {
      header: true,
      cells: headers.map((h, i) => ({ w: widths[i], fill: tableColor, valign: 'center', paras: text(h, { bold: true, size: 7.5, color: WHITE, align: aligns[i], after: 0 }) }))
    };
    const body = rows.map(r => ({
      cells: r.map((c, i) => ({
        w: widths[i], bottom: LINE,
        paras: typeof c === 'string' ? text(c, { size: 9, align: aligns[i], after: 0 }) : c.paras
      }))
    }));
    return table(widths, [hdr].concat(body));
  }

  // Same labels and number formats as createNativeDocumentPdf: "INR 1,234.00" / "AED 1,234.00".
  function moneyFor(currency) {
    const locale = currency === 'AED' ? 'en-AE' : 'en-IN';
    const fmt = v => Number(v || 0).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const money = v => { const n = num(v); return (n < 0 ? '-' : '') + currency + ' ' + fmt(Math.abs(n)); };
    return { fmt, money };
  }
  const rupeeClean = v => String(v == null ? '' : v).replace(/₹/g, 'INR ');

  // ---------- documents ----------
  // Mirrors pdf-engine.js buildPdf (the live PDF: crm.js createNativeDocumentPdf is replaced at runtime).
  const PDF_FORMAT = {
    Quotation: { title: 'QUOTATION', payment: false },
    Invoice: { title: 'INVOICE', payment: true },
    Proforma: { title: 'PROFORMA INVOICE', payment: true },
    Receipt: { title: 'PAYMENT RECEIPT', payment: false }
  };
  const PDF_GOLD = '997333', PDF_INK = '201D1A', PDF_MUTED = '696357', PDF_RULE = 'C6B9A5';

  function documentDocx(record, type, options) {
    const doc = record || {};
    const o = options || {};
    const kind = type === 'Final Invoice' ? 'Invoice' : (PDF_FORMAT[type] ? type : 'Quotation');
    const f = PDF_FORMAT[kind];
    const { margin, width } = layout({ margin: 18 });
    const b = doc.business || {};
    const client = doc.client || {};
    const quote = kind === 'Quotation', receipt = kind === 'Receipt', invoice = kind === 'Invoice', proforma = kind === 'Proforma';
    const voucher = receipt && doc.receiptKind === 'Payment voucher';
    const cur = doc.currency || 'INR';
    // buildPdf money(): "<currency> <en-IN number>", negative as "INR -500.00"
    const money = v => cur + ' ' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    FONT = 'Times New Roman';

    const title = receipt && voucher ? 'PAYMENT VOUCHER' : (invoice && doc.billingMode === 'service-wise' ? 'BALANCE INVOICE' : f.title);
    const baseNumber = String(doc.number || '');
    const suffix = voucher ? ' VOUCHER' : ' RECEIPT';
    const number = receipt && baseNumber && !baseNumber.endsWith(suffix) ? baseNumber + suffix : baseNumber;
    const textOf = (t, x) => text(t, { color: PDF_INK, ...x });

    // header
    const bizName = String(b.name || "Eric's Designs").toUpperCase();
    const tagline = b.tagline || (quote ? 'Creative & Digital Marketing Agency' : 'Marketing & Creative Design Studio');
    let body;
    if (quote) {
      body = (hasLogo(o.logo) ? para(logoXml(o.logo), { align: 'right', after: 0 }) : '')
        + textOf(bizName, { bold: true, size: 16, after: 20 })
        + textOf(tagline, { italic: true, size: 9, color: PDF_MUTED, after: 120 })
        + textOf(title, { bold: true, size: 22, color: PDF_GOLD, after: 40, borderBottom: PDF_RULE });
    } else {
      const left = (hasLogo(o.logo) ? para(logoXml(o.logo), { after: 40 }) : '')
        + textOf(bizName, { bold: true, size: 16, color: PDF_GOLD, after: 20 })
        + textOf(tagline, { italic: true, size: 8.5, color: PDF_MUTED, after: 0 });
      const right = textOf(title, { bold: true, size: proforma ? 15 : 18, align: 'right', after: 0 });
      body = twoCol(width, left, right, 'center') + para('', { after: 60, borderBottom: PDF_RULE });
    }

    // client block (left) + details (right)
    const labelled = (k, v) => textOf(k + '  ' + v, { after: 20 });
    let leftLines;
    if (quote) {
      leftLines = [['DATE', doc.date], ['VALID UNTIL', doc.due]].filter(([, v]) => v).map(([k, v]) => labelled(k, v)).join('')
        + [client.name, client.contact, client.address, client.email, client.phone, client.gstin].filter(Boolean).map(v => textOf(v, { after: 20 })).join('');
    } else if (receipt) {
      leftLines = [[voucher ? 'PAYEE' : 'CLIENT', client.name]].filter(([, v]) => v).map(([k, v]) => labelled(k, v)).join('');
    } else {
      leftLines = [['CLIENT', client.name], ['ADDRESS', client.address], ['EMAIL', client.email], ['PHONE', client.phone], ['CONTACT', client.contact], ['GSTIN', client.gstin]]
        .filter(([, v]) => v).map(([k, v]) => labelled(k, v)).join('');
    }
    const leftHead = quote ? 'QUOTATION DETAILS' : receipt ? (voucher ? 'PAID TO' : 'RECEIVED FROM') : 'BILL TO';
    const rightLines = [number, doc.status === 'Cancelled' ? 'CANCELLED' : null, !quote ? 'Date of issue: ' + (doc.date || '-') : null, !quote ? 'Due date: ' + (doc.due || '-') : null,
      'Currency: ' + cur, b.gstin ? 'GSTIN: ' + b.gstin : null].filter(Boolean);
    body += twoCol(width,
      textOf(leftHead, { bold: true, size: 8, color: PDF_GOLD, after: 80 }) + leftLines,
      textOf('DETAILS', { bold: true, size: 8, color: PDF_GOLD, align: 'right', after: 80 }) + rightLines.map(v => textOf(v, { color: PDF_MUTED, align: 'right', after: 20 })).join(''));

    const heading = label => textOf(label, { bold: true, size: 8.5, color: PDF_GOLD, before: 160, after: 40, keepNext: true, borderBottom: PDF_RULE, borderSize: 4 });
    if (doc.projectSummary || doc.project) {
      body += heading('PROJECT SUMMARY') + textOf(doc.projectSummary || doc.project, { after: 60 });
    }

    // table
    const sectionLabel = receipt ? (voucher ? 'PAYMENTS MADE' : 'PAYMENTS RECEIVED') : quote ? 'SERVICES QUOTED' : proforma ? 'SERVICES TO BE PROVIDED' : 'SERVICES PROVIDED';
    body += textOf(sectionLabel, { bold: true, size: 8.5, color: PDF_GOLD, before: 200, after: 60, keepNext: true });
    const mmw = arr => { const w = arr.map(x => Math.round(x * 56.7)); w[w.length - 1] += width - w.reduce((a, c) => a + c, 0); return w; };
    let widths, headers, aligns, rows;
    if (receipt) {
      const payments = doc.payments || [];
      widths = voucher ? mmw([27, 67, 43, 37]) : mmw([37, 100, 37]);
      headers = voucher ? ['DATE', 'INFO', 'METHOD', 'AMOUNT'] : ['DATE', 'REFERENCE / METHOD', 'AMOUNT'];
      aligns = voucher ? ['left', 'left', 'left', 'right'] : ['left', 'left', 'right'];
      rows = payments.map(p => (voucher
        ? [p.date || '-', p.info || 'Payment made', p.method || p.reference || '—', money(p.amount)]
        : [p.date || '-', p.reference || p.method || 'Payment received', money(p.amount)]));
    } else {
      const items = doc.items || [];
      const desc = it => (it.description ? textOf(it.description, { size: 8.5, color: PDF_MUTED, after: 0 }) : '');
      const nameCell = it => ({ paras: textOf(it.name || '-', { bold: true, size: 8.5, after: 20 }) + desc(it) });
      if (quote) {
        widths = mmw([31 - 18, 52, 81, 28]);
        headers = ['NO.', 'SERVICE', 'DESCRIPTION', 'PRICE'];
        aligns = ['left', 'left', 'left', 'right'];
        rows = items.map((it, i) => [String(i + 1).padStart(2, '0'), { paras: textOf(it.name || '-', { bold: true, size: 8.5, after: 0 }) }, { paras: textOf(it.description || '', { size: 8.5, color: PDF_MUTED, after: 0 }) }, it.rateText ? rupeeClean(it.rateText) : money(it.rate)]);
      } else if (proforma) {
        widths = [width];
        headers = ['SERVICE DESCRIPTION'];
        aligns = ['left'];
        rows = items.map(it => [nameCell(it)]);
      } else {
        widths = mmw([10, 93, 15, 27, 29]);
        headers = ['#', 'SERVICE DESCRIPTION', 'QTY', 'RATE', 'AMOUNT'];
        aligns = ['left', 'left', 'right', 'right', 'right'];
        rows = items.map((it, i) => [String(i + 1), nameCell(it), String(it.qty ?? 1), it.rateText ? rupeeClean(it.rateText) : money(it.rate), money(Number(it.qty ?? 1) * Number(it.rate || 0))]);
      }
    }
    if (!rows.length) rows = [headers.map((_, i) => (i === (headers.length > 1 ? 1 : 0) ? (receipt ? 'No payments recorded.' : 'No services recorded.') : ''))];
    body += dataTable(widths, headers, aligns, rows, PDF_INK);

    // totals (computed exactly as buildPdf does; totalsFn is not used)
    const items = doc.items || [];
    const projectSubtotal = items.reduce((a, i) => a + Number(i.qty ?? 1) * Number(i.rate || 0), 0);
    const projectDiscount = projectSubtotal * Number(doc.discount || 0) / 100;
    const projectTax = (projectSubtotal - projectDiscount) * Number(doc.tax || 0) / 100;
    const projectTotal = projectSubtotal - projectDiscount + projectTax;
    const lineAdvance = items.reduce((a, i) => a + Number(i.proformaAmount || 0), 0);
    const advanceAmount = Number(doc.advanceAmount ?? (lineAdvance > 0 ? lineAdvance : projectTotal * 0.5));
    const subtotal = proforma ? projectTotal : projectSubtotal;
    const discount = proforma ? 0 : projectDiscount;
    const tax = proforma ? 0 : projectTax;
    const total = proforma ? advanceAmount : projectTotal;
    const paid = (doc.payments || []).reduce((a, p) => a + Number(p.amount || 0), 0);
    if (quote) {
      // Optional total (quotation-total.js), only when the quotation has Show total ticked.
      const engine = (typeof window !== 'undefined' && window.crmQuotationTotal) || (typeof require === 'function' ? require('./quotation-total.js') : null);
      const qt = engine ? engine.summary(doc) : { show: false };
      if (qt.show) body += para('', { after: 60 }) + totalsTable(width, qt.rows.map(row => ({ ...row, value: money(row.value) })), PDF_GOLD, 0.6);
      body += textOf('Tailored services are provided on request', { italic: true, size: 10, align: 'center', before: 120, after: 120 });
    } else {
      const trows = receipt ? [{ label: voucher ? 'PAYMENT MADE' : 'PAYMENT RECEIVED', value: money(paid), strong: true }]
        : proforma ? [{ label: 'TOTAL PROJECT VALUE', value: money(projectTotal) }, { label: 'ADVANCE AMOUNT REQUIRED', value: money(advanceAmount), strong: true }]
          : [{ label: 'Subtotal', value: money(subtotal) }]
            .concat(discount ? [{ label: 'Discount', value: money(-discount) }] : [])
            .concat(tax ? [{ label: 'GST / tax (' + Number(doc.tax) + '%)', value: money(tax) }] : [])
            .concat([{ label: 'TOTAL DUE', value: money(total), strong: true }])
            .concat(invoice && paid ? [{ label: 'Paid', value: money(paid) }, { label: 'BALANCE DUE', value: money(Math.max(0, total - paid)), strong: true }] : []);
      body += para('', { after: 60 }) + totalsTable(width, trows, PDF_GOLD, proforma ? 0.7 : 0.32);
    }

    // payment details (same defaults as buildPdf; an empty string hides a line)
    if (f.payment) {
      const pay = [['Account Holder', b.account ?? 'ERIC RODGERS'], ['Account Number', b.accountNo ?? '50100486607332'], ['IFSC', b.ifsc ?? 'HDFC0000682'],
        ['Bank / Branch', b.bank ?? 'HDFC Bank, ALAPPUZHA'], ['UPI ID', b.upi ?? 'ericrodgers555@oksbi']].filter(([, v]) => v);
      if (pay.length) body += heading('PAYMENT DETAILS') + pay.map(([k, v]) => textOf(k + ': ' + v, { bold: true, size: 9, color: PDF_MUTED, after: 20 })).join('');
    }

    // terms / notes
    const termsRaw = receipt ? (doc.receiptNotes || (voucher ? 'This voucher confirms the payment made by Eric’s Designs.' : 'This receipt confirms the payments listed above.')) : doc.terms;
    const termLines = cleanText(termsRaw || '').split('\n').filter(s => s.trim());
    if (termLines.length) {
      body += heading(receipt ? (voucher ? 'VOUCHER NOTES' : 'RECEIPT NOTES') : 'TERMS & CONDITIONS')
        + termLines.map(t => textOf(t, { size: 9, color: PDF_MUTED, indent: 113, after: 40 })).join('');
    }

    // closing + footer
    body += para('', { before: 120, after: 60, borderBottom: PDF_RULE, borderSize: 4 });
    const thanks = receipt ? (voucher ? 'Payment voucher issued by Eric’s Designs.' : 'Thank you for your payment.') : quote ? "Thank you for considering Eric's Designs." : "Thank you for choosing Eric's Designs.";
    body += textOf(thanks, { italic: true, size: 9, color: PDF_MUTED, align: quote ? 'left' : 'center', after: 60 });
    if (b.email || b.phone) body += textOf([b.phone, b.email].filter(Boolean).join(' | '), { size: 8, color: PDF_MUTED, after: 60 });
    body += textOf([b.name || "Eric's Designs", b.address].filter(Boolean).join(' - '), { size: 7, color: PDF_MUTED, align: 'center', before: 60, after: 0 });
    return buildPackage(body, margin, o.logo);
  }

  // ---------- statement ----------
  function statementDocx(statement, options) {
    const o = options || {};
    const st = statement || { currency: 'INR', opening: 0, rows: [], totals: { charged: 0, paid: 0, balance: 0 }, overdue: { amount: 0, since: '' } };
    const profile = { ...DEFAULT_PROFILE, footerNote: 'Thank you for choosing Eric’s Designs.', footerSubnote: 'We appreciate your business.', ...(o.profile || {}) };
    FONT = 'Calibri';
    const { margin, width } = layout(profile);
    const gold = hex(profile.accentColor, 'BE9D4E');
    const tableColor = hex(profile.tableColor, '1F2B1B');
    const business = o.business || {};
    const client = o.client || {};
    const currency = st.currency === 'AED' ? 'AED' : 'INR';
    const { money } = moneyFor(currency);

    let body = headerBlock(width, {
      logo: o.logo, businessName: business.name || "Eric's Designs", gold,
      titleLines: [{ text: 'STATEMENT OF ACCOUNT', bold: true, size: 17 }, { text: currency + ' statement', size: 8.5, color: MUTED }]
    });
    const leftParas = text('STATEMENT FOR', { bold: true, size: 8.5, color: gold, after: 80 })
      + text(client.name || '-', { bold: true, size: 11, after: 40 })
      + [client.contact, client.address, client.phone].filter(Boolean).map(v => text(v, { after: 20 })).join('');
    const period = o.from || o.to ? (o.from || 'Start') + ' to ' + (o.to || o.today || 'today') : 'All dates';
    const rightParas = text('DETAILS', { bold: true, size: 8.5, color: gold, align: 'right', after: 80 })
      + [['Statement date', o.today || ''], ['Period', period], ['Currency', currency]].map(([k, v]) => text(k + ': ' + v, { align: 'right', after: 20 })).join('');
    body += twoCol(width, leftParas, rightParas);
    body += para('', { after: 120 });

    const wDate = 1250, wDoc = 1400, wCh = 1500, wPd = 1500, wBal = 1600;
    const widths = [wDate, wDoc, width - wDate - wDoc - wCh - wPd - wBal, wCh, wPd, wBal];
    // A negative balance is money held for the client: show it as credit, like the statement PDF.
    const bal = v => (Number(v) < -0.005 ? money(-Number(v)) + ' Cr' : money(Math.abs(Number(v) || 0) <= 0.005 ? 0 : v));
    const rows = [['', '', 'Opening balance', '', '', bal(st.opening)]];
    (st.rows || []).forEach(r => rows.push([
      r.date || '', r.number || '', String(r.details || '') + (r.overdue ? ' (overdue' + (r.daysOverdue ? ' ' + r.daysOverdue + (r.daysOverdue === 1 ? ' day' : ' days') : '') + ')' : ''),
      r.charged ? money(r.charged) : '', (r.paid || r.adjusted) ? money(r.paid || r.adjusted) : '', bal(r.balance)
    ]));
    if (!(st.rows || []).length) rows.push(['', '', 'No transactions in this period.', '', '', '']);
    body += dataTable(widths, ['DATE', 'DOCUMENT', 'DETAILS', 'CHARGED', 'PAID', 'BALANCE'], ['left', 'left', 'left', 'right', 'right', 'right'], rows, tableColor);

    const t = st.totals || { charged: 0, paid: 0, balance: 0 };
    body += para('', { after: 80, borderBottom: gold });
    body += totalsTable(width, [
      { label: 'Total charged', value: money(t.charged) },
      { label: 'Total paid', value: money(t.paid) }
    ].concat(Number(t.adjusted) > 0 ? [{ label: 'TDS & adjustments', value: money(t.adjusted) }] : [], [
      { label: Number(t.balance) < -0.005 ? 'Credit balance' : 'Total balance due', value: bal(t.balance), strong: true }
    ]), gold);
    const od = st.overdue || { amount: 0, since: '' };
    if (num(od.amount) > 0) {
      body += text('Overdue as of ' + (o.today || '') + ': ' + money(od.amount) + (od.since ? ' (oldest due ' + od.since + ')' : ''), { bold: true, color: gold, align: 'right', before: 100, after: 60 });
    }
    body += footerBlock(profile, business, gold);
    return buildPackage(body, margin, o.logo);
  }

  const api = { zip, documentDocx, statementDocx };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmDocx = api;
})(typeof window !== 'undefined' ? window : globalThis);
