# Word, compact pipeline, Outsourced section, client ledger — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a compact pipeline, an Outsourced section, a client payment ledger (statement + overview) and editable Word (.docx) downloads to the CRM.

**Architecture:** Classic browser JS. Pure logic goes in UMD modules (pattern: `sync-merge.js`, `outsourcing-engine.js`: `module.exports` in Node, `window.<name>` in the browser) with `node:test` tests in `tests/*.test.cjs`. UI goes in browser-only scripts that wrap globals once (`render`, `nav`, `pipeline`), following `contracts.js:144-149` (own `view`, sidebar button, mobile More entry) and `outsourcing.js` (guarded `afterRender`).

**Tech Stack:** Plain JS, jsPDF (already in `assets/jspdf.umd.min.js`, loaded via `loadInvoicePdfLibrary()`), Node `node:test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-26-word-pipeline-outsourced-ledger-design.md` (binding authority).

## Global Constraints

- Never add INR and AED together; every total is per currency. Currency = `doc.currency || 'INR'` (anything other than `'AED'` is INR).
- Invoices counted = `type === 'Invoice'` and `status(doc)` not `'Draft'` or `'Cancelled'`. Proformas are never charges. Quotations never appear in the ledger.
- Paid = recorded `payments[]` entries only (`{id, date, amount, reference, sourceProformaId?}`). A payment on an invoice with `sourceProformaId` that also exists on that proforma (same `id`, or same date+amount when ids differ) is listed once, as the invoice payment.
- Invoice status says Paid but `payments[]` is empty → counted unpaid, note exactly `Marked paid, no payment recorded — check`. Never change records.
- Client files (PDF/Word) never contain: provider names/costs, commission, internal notes, staff names, owner payouts.
- Do not change existing PDF output (`pdf-engine.js`, `createNativeDocumentPdf`) or document numbering.
- Each new script: add to `scripts/sync-dist.cjs` list and to both `classic.html` and `index.html` after `outsourcing.js`, with `?v=20261126-<name>-r1`; run `npm run build:dist`.
- 375px phones readable, 44px tap targets, all text through `esc()`.
- Existing `tests/client-process-service-billing.test.cjs` fails before this work; ignore it.

## Review Focus

1. A client with both INR and AED invoices → two separate statements/overview rows, never one summed figure. (Task 3 test `separates currencies`.)
2. Proforma advance copied onto the invoice → listed once. (Task 3 test `advance counted once`.)
3. Statement with a `from` date → opening balance row equals the balance of everything before `from`. (Task 3 test `opening balance`.)
4. Document text with `&`, `<`, quotes or emoji in names/descriptions → Word file still opens. (Task 5 test `escapes xml`.)
5. Line items with `outsourced` data → no provider name or cost in the Word XML. (Task 5 test `no internal data`.)

---

### Task 1: Compact pipeline

**Files:**
- Create: `pipeline-compact.js`, `tests/pipeline-compact.test.cjs`
- Modify: `cirrel-ui.css` (section `/* Compact pipeline (2026-11-26) */`), `classic.html`, `index.html`, `scripts/sync-dist.cjs`

**Interfaces:**
- Consumes: `pipelineEntries()` (crm.js; items `{kind:'document'|'client', stage, client, document?, value?}`), `STAGES`, `pipelineDrop(stage,event)`, `pipelineDocumentDrag(event,id)`, `leadScoreMarkup(client)`, `status(doc)`, `fmt(doc,value)`, `docLabel(type)`, `esc()`.
- Produces: `window.crmPipelineCompact.cardData(entry) -> {id, kind, title, amountText, statusText, statusTone}`.

- [ ] **Step 1: Failing tests** in `tests/pipeline-compact.test.cjs` (load the file in a `node:vm` context with stubbed `fmt`, `status`, `docLabel`):
  - `document card`: entry with document value 12000 INR, status `Sent` → `{kind:'document', title:client.name, amountText: fmt(...), statusText:'Sent'}`.
  - `amount not set`: value 0 → `amountText === 'not set'`.
  - `lead card`: `kind:'client'` → `amountText === ''`, `statusText === 'Lead'`.
- [ ] **Step 2:** Run `node --test tests/pipeline-compact.test.cjs` → FAIL.
- [ ] **Step 3:** Implement `cardData`, then wrap `window.pipeline` once: same header and lanes (keep the lane `ondragover/ondrop` markup and counts), each card is one compact `<article class="lead-card compact-card">` (name, amount, status dot; lead cards show `leadScoreMarkup`), draggable exactly as today. Click/Enter/Space opens a side panel `#pipelineCardPanel` (role="dialog", Esc and close button close it) showing: document cards → project, document type + number, status, amount, button "Open client profile →" (`selectedClient=id; view='Clients'; render()`); lead cards → stage, contact (phone/email), source, next follow-up, same button.
- [ ] **Step 4:** Tests PASS; `npm run build:dist`; in the browser pane check drag between lanes still moves a quotation and a lead.
- [ ] **Step 5:** Commit `Make pipeline cards compact with a details panel`.

### Task 2: Outsourced section

**Files:**
- Create: `outsourced-section.js`
- Modify: `outsourcing-engine.js` (add one function), `tests/outsourcing-engine.test.cjs`, `outsourcing.js` (stop inserting the report on Accounts; insert a one-line link instead), `cirrel-ui.css`, html files, `scripts/sync-dist.cjs`

**Interfaces:**
- Consumes: `window.crmOutsourcingReport.buildRows`, existing report markup function in `outsourcing.js`, `markVendorBillPaid(id)`, `db.vendorBills`.
- Produces: `crmOutsourcing.providerSummary(state) -> [{provider, currency, cost, paid, due}]` (from bills with `category === 'Outsourced services'` grouped by `providerKey` + currency; `cost` = sum of all those bills, `paid` = Paid ones, `due` = cost − paid, round2).

- [ ] **Step 1: Failing tests** in `tests/outsourcing-engine.test.cjs`: `providerSummary groups by provider and currency` (two INR bills for Pixel Studio, one Paid 3000 one Pending 1000, plus one AED bill → two rows; INR row `{cost:4000, paid:3000, due:1000}`); `providerSummary ignores other categories`.
- [ ] **Step 2:** Run `node --test tests/outsourcing-engine.test.cjs` → FAIL.
- [ ] **Step 3:** Implement `providerSummary`. New view `'Outsourced'` (pattern `contracts.js:144-149`: sidebar button placed after Accounts, mobile More entry, ea360 group `FINANCE & PEOPLE` if that list is the sidebar source). Page: commission report (moved), provider summary table, open provider bills (status not Paid) with "Mark paid". Accounts shows `Outsourced services & commission → Open Outsourced` link where the report was.
- [ ] **Step 4:** Tests PASS (`node --test tests/outsourcing-*.test.cjs`); `npm run build:dist`.
- [ ] **Step 5:** Commit `Add Outsourced section with provider summary`.

### Task 3: Ledger engine

**Files:**
- Create: `ledger-engine.js` (UMD, `window.crmLedger`), `tests/ledger-engine.test.cjs`

**Interfaces:**
- Consumes: `state` = `db`; `totalsFn(doc) -> {total, paid, balance}` (pass `totals`); `statusFn(doc)` (pass `status`).
- Produces:
  - `crmLedger.clientStatement(state, clientId, {currency, from, to, today, totalsFn, statusFn}) -> {currency, opening, rows:[{date, documentId, number, details, charged, paid, balance, kind:'invoice'|'payment'|'advance', overdue?, note?}], totals:{charged, paid, balance}, overdue:{amount, since}}`
  - `crmLedger.clientCurrencies(state, clientId) -> ['INR','AED']` (currencies the client has invoices or advances in).
  - `crmLedger.overview(state, {today, totalsFn, statusFn}) -> {rows:[{clientId, name, currency, invoiced, paid, outstanding, overdue, lastPayment}], totals:{INR:{...}, AED:{...}}}`
- Rules: invoice row on `doc.date` with `charged = totalsFn(doc).total`, details `Invoice · <project or first item name>`; payment row per payment, details `Payment · <reference or 'Payment'>`; proforma payment row details `Advance received (<proforma number>)`; sort by date, invoice before payment on the same date; overdue = invoice `due < today` and its own balance > 0; `from`/`to` inclusive, YYYY-MM-DD.

- [ ] **Step 1: Failing tests**: `invoice and payment running balance` (invoice 12000, payment 5000 → balances 12000, 7000); `separates currencies`; `advance counted once` (proforma payment p1 2000, invoice carrying `{...p1, sourceProformaId}` → one paid row of 2000); `advance before invoice goes negative` (advance 2000 only → balance −2000); `opening balance` (from after first invoice → `opening` equals prior balance, rows only in range); `draft and cancelled invoices excluded`; `quotations excluded`; `marked paid without payment` (status Paid, no payments → still charged, note `Marked paid, no payment recorded — check`); `overdue` (due before today, unpaid → `overdue.amount`, `since` = earliest due); `overview totals per currency`.
- [ ] **Step 2:** Run `node --test tests/ledger-engine.test.cjs` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `Add client ledger engine`.

### Task 4: Ledger screens and statement PDF

**Files:**
- Create: `client-ledger.js`, `statement-pdf.js` (UMD; browser `window.createStatementPdf`)
- Modify: `cirrel-ui.css`, html files, `scripts/sync-dist.cjs`
- Test: `tests/statement-pdf.test.cjs`

**Interfaces:**
- Consumes: `crmLedger.*` (Task 3), `clientDetail` render output (client profile, crm.js), `loadInvoicePdfLibrary()`, `downloadPdfFile(file)`, `getPdfProfile('Invoice')`, `db.settings` (business block).
- Produces: `createStatementPdf(statement, {business, client, jsPDF, logo}) -> Blob/File` like `createNativeDocumentPdf` returns; `window.crmClientLedger.open(clientId)`.

- [ ] **Step 1: Failing test** `tests/statement-pdf.test.cjs`: with a stub jsPDF recording `text()` calls, statement with one invoice and one payment → recorded text includes `STATEMENT OF ACCOUNT`, client name, invoice number, `Opening balance`, `Total`, and never includes a provider name present on the invoice's `items[].outsourced`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `statement-pdf.js`: invoice letterhead look (logo, business block, client block from `createNativeDocumentPdf` style: same colours from `getPdfProfile('Invoice')`, `INR `/`AED ` money labels), table Date / Document / Details / Charged / Paid / Balance, opening balance first row, totals + overdue summary below, page breaks. Then `client-ledger.js`: "Ledger" section appended to the client profile (after render when `view==='Clients' && selectedClient`), with currency select, from/to dates, table, overdue marks, notes, **Download PDF** (file name `Statement <client name> <currency> <to or today>.pdf`). New view `'Ledger'` (sidebar after Outsourced, mobile More): overview table with search box and sortable headers, per-currency totals, row click → `selectedClient=id; view='Clients'; render()` then scroll to the Ledger section.
- [ ] **Step 4:** Tests PASS; `npm run build:dist`; check client profile and Ledger view in the browser pane on desktop and 375px.
- [ ] **Step 5:** Commit `Add client statement, ledger overview and statement PDF`.

### Task 5: Word (.docx) engine

**Files:**
- Create: `docx-engine.js` (UMD, `window.crmDocx`), `tests/docx-engine.test.cjs`

**Interfaces:**
- Consumes: a document record (as passed to `createNativeDocumentPdf(document, type)`: `business || db.settings`, `client`, `items`, `discount`, `tax`, `currency`, `number`, `date`, `due`, `project`, `terms`, `payments`), `totalsFn`, `profile` (`getPdfProfile(type)`: `title`, `accentColor`), optional `logo` `{bytes: Uint8Array, type:'png'|'jpeg', widthPx, heightPx}`.
- Produces:
  - `crmDocx.zip(files: [{name, data: Uint8Array|string}]) -> Uint8Array` (stored ZIP, CRC-32, UTF-8 names).
  - `crmDocx.documentDocx(record, type: 'Quotation'|'Proforma'|'Invoice'|'Receipt', {totalsFn, profile, logo}) -> Uint8Array`
  - `crmDocx.statementDocx(statement, {business, client, logo}) -> Uint8Array`
- Content per type = the sections and labels `createNativeDocumentPdf` (crm.js) prints for that type (title, client heading `BILL TO`/`CUSTOMER`/`PREPARED FOR`, date labels, services heading, totals rows, payments/balance where it prints them, terms, bank/payment details). Receipt mirrors `createPaymentReceiptPdf`. Real Word tables (`w:tbl`), normal paragraphs, A4 page size, logo as inline picture when given. Minimal parts: `[Content_Types].xml`, `_rels/.rels`, `word/document.xml`, `word/styles.xml`, `word/_rels/document.xml.rels`, `word/media/logo.*` when logo given.

- [ ] **Step 1: Failing tests**: `zip is readable` (write zip of two files to a temp dir and run `unzip -t` via `child_process`; skip with a message if `unzip` missing, and also assert local header signature `PK\x03\x04` and end record `PK\x05\x06`); `invoice docx has values` (document.xml contains number `ED-0080`, client name, item name, total text); `escapes xml` (client name `A & B <Co> "x" 😀` → document.xml contains `A &amp; B &lt;Co&gt;` and the zip still passes `unzip -t`); `no internal data` (item with `outsourced:{provider:'Pixel Studio', cost:6000}` → no `Pixel Studio` and no `6000` cost string in any part); `statement docx` (contains `STATEMENT OF ACCOUNT`, opening balance, row numbers); `AED labels` (AED record → amounts prefixed `AED`).
- [ ] **Step 2:** Run `node --test tests/docx-engine.test.cjs` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** PASS. Also open one generated file in Word (or LibreOffice if present) once and confirm it opens without a repair prompt; note result in the report.
- [ ] **Step 5:** Commit `Add Word document engine`.

### Task 6: Download Word buttons

**Files:**
- Create: `word-export.js`
- Modify: `client-ledger.js` (statement Word button), html files, `scripts/sync-dist.cjs`, `cirrel-ui.css` if needed

**Interfaces:**
- Consumes: `crmDocx.*` (Task 5), `documentForDelivery(id)`, `getPdfProfile(type)`, `totals`, logo asset used by the PDF (`assets/pdf-quotation-logo-clean.png` or what `createNativeDocumentPdf` loads), statement from Task 4.
- Produces: `window.downloadDocumentWord(id)`, `window.downloadReceiptWord(invoiceId)`, `window.crmClientLedger.downloadWord()`.

- [ ] **Step 1:** After each render, add a **Download Word** button right after every `Download PDF` button that calls `downloadDocumentPdf('<id>')` (same id), and after `Download payment receipt PDF` / `Download receipt PDF` buttons (`downloadReceiptWord`). No duplicates on re-render.
- [ ] **Step 2:** `downloadDocumentWord(id)`: build, save as `<number> <client name>.docx` via Blob (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`) and a temporary `<a download>`; toasts `Creating Word file…` / `Word file downloaded.`; errors toast the message.
- [ ] **Step 3:** Statement **Download Word** next to its Download PDF.
- [ ] **Step 4:** `npm run build:dist`; in the browser pane click each button for a quotation, proforma, invoice, receipt and statement; files download. Run all new tests: `node --test tests/pipeline-compact.test.cjs tests/outsourcing-engine.test.cjs tests/ledger-engine.test.cjs tests/statement-pdf.test.cjs tests/docx-engine.test.cjs tests/outsourcing-persist.test.cjs tests/outsourcing-report.test.cjs`.
- [ ] **Step 5:** Commit `Add Download Word for documents, receipts and statements`.
