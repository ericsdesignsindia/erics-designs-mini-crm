# Design — Word documents, compact pipeline, Outsourced section, client ledger

Date: 2026-11-26. Owner: Eric Rodgers (Eric's Designs). Status: draft for owner approval.

Four independent pieces in one CRM (classic HTML/CSS/JS; `classic.html` and `index.html` load
scripts in order; later scripts wrap globals such as `render`, `persist`, `nav`). Build order:
1 Pipeline → 2 Outsourced section → 3 Ledger → 4 Word. Each piece ships on its own.

## Business rules that bind every piece

- Cash basis. Accepted ≠ paid. Never add INR and AED together; every total is per currency.
- Do not change existing records, numbering (ED-Q-/ED-P-/ED-/ED-R-), or the existing PDF engine output.
- Nothing internal reaches a client file: provider names/costs, commission, internal notes,
  staff names, owner payouts.
- Owner payouts (Eric Rodgers, Tanishka Alphonso) are not client transactions.

## 1. Compact pipeline

**Why:** today's cards (name, status, project, amount, document number, hint text, profile button)
make the board long and hard to scan.

- Card = one or two lines: client name, amount (or "not set"), small status dot. Same lanes and counts.
- Click / Enter / Space on a card opens a side panel (reuse the existing quick drawer,
  `pipelineDrawerClientId`, if it fits) showing project, document type + number, status, amount,
  and "Open client profile →".
- Drag-and-drop between stages keeps working exactly as today (quotations and leads).
- Readable on 375px phones; 44px tap targets; keyboard reachable.

## 2. Outsourced section

**Why:** outsourcing info is split between the editor panel and the bottom of Accounts.

- New sidebar / mobile More item **Outsourced** (own `view`).
- Contents: (a) the existing "Outsourced services & commission" report, moved here from Accounts
  (Accounts keeps a one-line link to it); (b) per-provider summary per currency: total provider
  cost, paid, still due; (c) open provider bills with the existing **Mark paid** action.
- Reuse `window.crmOutsourcingReport.buildRows` and the engine; no rule changes.
- The "Outsourced" tick per document line stays in the document editor.

## 3. Client payment ledger

**Why:** owner checks a client's position and sends the client a statement.

**Per client — Statement of account** (new "Ledger" area on the client profile):
- Rows sorted by date: **Charged** = each Invoice (not Draft/Cancelled) on its issue date, total incl.
  tax; **Paid** = each recorded payment (date, method/reference); running **Balance**.
- Proforma is never a charge. A payment recorded on a proforma shows as
  "Advance received (ED-P-xxxx)" under Paid, so the balance may go negative while the advance is held.
- **No double counting:** when an invoice copies a proforma advance (`payments[].sourceProformaId`),
  that payment is listed once only.
- Quotations never appear.
- Filters: date range (opening balance row = balance before the start date), currency
  (one statement per currency; INR and AED never combined).
- Overdue invoices (past due, balance > 0) marked; summary line shows total overdue.
- Exports for the client: **Download PDF** and **Download Word** (Word via piece 4), letterhead style.

**All clients — Ledger overview** (new section): one row per client per currency: invoiced, paid,
outstanding, overdue, last payment date. Totals per currency. Search + sort. Click → that
client's statement.

## 4. Word (.docx) generation

**Why:** owner edits wording/prices/terms in Word before sending to the client.

- **Download Word** next to Download PDF for Quotation, Proforma, Invoice, Payment receipt, and the
  client Statement of account.
- Real `.docx` built in the browser from the document data, laid out like the PDF: logo, company
  block, client block, document meta (number, date, due/valid until, project), services table
  (name, description, qty, rate, amount), subtotal / discount / tax / total, paid / balance where
  the PDF shows them, terms, bank/payment details. All normal editable Word text and tables.
- One-way: edits made in Word do not come back into the CRM.
- No new npm dependency. A small zip writer (stored, no compression is acceptable) plus
  WordprocessingML strings in a new script.
- File name like the PDF's (e.g. `ED-0080 Daylybody.docx`).

## Approaches considered (owner picked)

- Word: **A. generate a new .docx from data (picked)** — matches PDF, reliable, most work;
  B. fill the 4 existing templates in `assets/word-templates` — placeholders inconsistent and split
  across Word runs, quotation template has fixed sample services, would not match PDF;
  C. HTML saved as .doc — fastest but opens in web layout, logo/borders shift.
- Pipeline, Outsourced, Ledger: one sensible way each (extend existing views and data; no new
  storage, no server changes).

## Goals / non-goals / anti-goals

- Goals: the four pieces above, desktop and mobile, Windows app (loads the live site) included.
- Non-goals: importing edited Word files, emailing from the CRM, accountant exports, server changes,
  new data fields beyond what a piece strictly needs.
- Anti-goals: any total mixing currencies; a client file leaking internal data; a payment counted
  twice; breaking drag-and-drop; changing how existing PDFs look.

## Answers from the builder check

- **Receipts are not separate records.** `createPaymentReceiptPdf(invoice)` (pdf-engine.js) renders
  a receipt from an invoice's `payments[]` on the fly. The ledger reads only documents' `payments[]`
  (`{id, date, amount, reference}`), never receipts, so nothing is counted twice.
- **Currency** is per document (`doc.currency || 'INR'`). One client may have INR and AED documents;
  each currency gets its own statement and overview row. A missing currency is treated as INR.
- **Invoices counted:** type Invoice, `status(doc)` not Draft or Cancelled. Overview is all time
  (date range applies only to the statement). Overdue = due date before today and balance > 0.
- **Outsourced:** provider bills already share the invoice currency (spec 2026-11-21); paid per
  provider = that provider's Paid bills.
- *Builder's call:* **Cash basis is strict.** Only recorded payments count as Paid. An invoice whose
  status says Paid but has no recorded payment shows as unpaid, with the note "Marked paid, no payment
  recorded — check". Records are not changed.
- *Builder's call:* **Statement layout** reuses the invoice letterhead (logo, company block, client
  block) with a Date / Document / Details / Charged / Paid / Balance table: opening balance as the
  first row, totals and overdue summary below. PDF and Word match.
- *Builder's call:* **Ledger ships with Download PDF only.** Download Word is added to the statement
  when piece 4 lands. No disabled button.
- *Builder's call:* **Word fidelity** uses the current PDF output per document type as the reference:
  same sections and rows (discount, tax, paid/balance only where that PDF shows them). Fonts and
  spacing may be simpler.
- *Builder's call:* **Lead cards** show name, "Lead" plus the existing lead score, with no amount.
  The side panel shows the lead's fields (stage, contact, source, next follow-up) instead of document fields.

## Left to the builder

File/script names, exact markup, where the client-profile "Ledger" control sits, zip implementation,
tests (pure functions for ledger rows, docx builder and pipeline card data get `node:test` tests like
`tests/outsourcing-engine.test.cjs`). Cache tags `?v=` bump, `npm run build:dist`, `scripts/sync-dist.cjs`.
Deploy is manual on Render after owner approval.
