# Referral commission: design

Approved in conversation on 2026-12-14.

## Why

Eric sometimes pays commission to people who bring him a client or introduce him to a vendor. Today nothing in the CRM records what he owes them. The commission lives in his head or on WhatsApp, and project profit does not show it.

## What it does

- **Referral partners:** a list of people. Each has a name, a phone, a note and a usual deal: a % of the invoice, or a fixed amount.
- **Link on an invoice:** the document editor gets an internal "Referral commission" panel. In it you pick the partner, the reason (brought the client / introduced a vendor) and the deal (% or fixed). The partner's usual deal fills in first, and you can change it per invoice.
  - A "Save as this client's default" tick, applied when the invoice is saved, stores the deal in `db.referralDefaults` (keyed by client name, never on the client record). New invoices for that client start with it.
- **Quotations and proformas (added 2026-12-14):** the panel also shows on quotations and proformas. Every conversion (quotation → proforma → invoice) copies the document, so the link carries to the invoice. Only invoices raise bills.
  - A fixed deal on an invoice made from a quotation is split by that invoice's share of the quotation (before tax). A quotation split into several invoices or paid in stages never pays the fixed amount twice.
- **Per-service tick (added 2026-12-14):** when a document has two or more services, the panel lists each one with a tick, all ticked by default. Unticking sets `item.referralSkip = true`, which is copied through conversions. A % deal counts only the ticked services (after discount, before tax). A fixed deal split from a quotation uses each invoice's share of the quotation's ticked services.
- **% of provider cost (added 2026-12-14):** a third deal type. Base = the provider cost (`item.outsourced.cost`) of the ticked, outsourced services; lines that are not outsourced add nothing. It follows client payments like the other deals, the same as the provider's own bill.
- **Commission bills follow client payments:** owed = commission × the share of the invoice the client has paid.
  - % deal: the base is the invoice after discount and before tax.
  - Fixed deal: the fixed amount, in the same paid share.
  - The bill shows in "Bills to pay" (category "Referral commission") in the invoice's currency. Nothing is owed before the client pays.
- **Paying:** "Mark paid" uses the existing vendor-bill action, so the expense lands in Accounts under "Referral commission". INR and AED never mix.
- **Commissions page** in the sidebar, under Finance & People:
  - each partner, per currency, with earned, paid and due;
  - open commission bills, each with a Mark paid button;
  - invoices that carry a commission;
  - adding and editing partners.
- **Privacy:** commission never appears on PDFs, Word files, WhatsApp texts or the client portal. The portal sends only a fixed list of fields (`publicDocument` in server/server.js).

## Goals, non-goals, anti-goals

- **Goal:** know at a glance who is owed what, and pay only from money received.
- **Non-goal:** paying partners from the CRM, or messaging them automatically.
- **Non-goal:** tiered or time-based commission rules.
- **Anti-goal:** a commission that shows on anything the client sees.
- **Anti-goal:** an expense recorded before the client pays (accepted ≠ paid; cash basis).
- **Anti-goal:** INR and AED totals added together.

## Approaches considered

1. **Invoice-level link plus a client default, with bills that follow payments, mirroring Outsourced services (chosen).** It reuses the proven paid-share rule, vendorBills and Mark paid. Cost: a new editor panel and a page.
2. **Client-level link only.** Simpler, but one client can have one-off projects that a different person introduced. Without a per-invoice override it would be wrong.
3. **Manual commission bills only.** No automation, so it is easy to forget the bill or to pay before the client pays. That is the problem we are fixing.

## How it is built (builder's calls)

- **Data:**
  - `db.referralPartners`: `[{ id, name, phone, note, defaultType: 'percent'|'fixed', defaultValue }]`.
  - `doc.referral`: `{ partnerId, kind: 'client'|'vendor', type: 'percent'|'fixed', value }`.
  - `db.referralDefaults`: `[{ id, client: lower-case client name, partnerId, kind, type, value }]`, the default for new invoices.
  - Sync merges every top-level key, so the new key needs no server change.
- **Engine:** `referral-engine.js`, pure and testable like outsourcing-engine.js:
  - `invoiceCommission(doc, totalsFn)`;
  - `syncCommissionBills(state, { today, totalsFn })`;
  - `partnerSummary(state)`.
- **Bills:**
  - Fields: `{ id: 'rc-<invoiceId>-<n>', vendor: partner name, category: 'Referral commission', amount, currency, due, status, note, autoReferral: true, sourceInvoiceId, sourceInvoiceNumber, partnerId }`.
  - Only invoices count. Draft and Cancelled invoices are ignored.
  - Covered = Paid auto bills plus detached (hand-edited) commission bills for that invoice, in the invoice currency.
  - The single open auto bill is created, updated or removed to match the remainder.
  - Editing an auto bill by hand detaches it, with a confirm, as provider bills already do.
  - Due date: the latest client payment date + 7 days (same as provider bills).
- **Files:**
  - UI in `referral-commission.js`: editor panel, persist hook, page, nav button.
  - Styles appended to fernly-ui.css and cirrel-ui.css only if needed.
  - Script tags in classic.html and index.html, plus scripts/sync-dist.cjs.

## Provider payment terms (added 2026-12-17)

- Outsourced page, "Provider payment terms": per provider, either "Follows client payments" (default: owed cost × share the client has paid) or "Advance, balance on delivery" with an advance percent (1–99). Stored as `db.providerTerms = [{ key, advancePercent }]`.
- With advance terms (e.g. Sanya / Gudhal at 30%): the advance (30% of that provider's cost on the invoice) is owed once the client has paid anything on the invoice. The rest of a line's cost is owed once that line's "Work delivered" tick (`item.outsourced.delivered`, invoices only) is on and the client has paid the invoice in full.
- Bills still come from Invoices only, through the same sync: a paid advance bill counts as covered, so the balance appears as a new bill. Referral commission is unchanged.

## Bills from proforma advances (added 2026-12-17)

- A saved proforma (not Draft or Cancelled) with an advance payment raises provider and commission bills like an invoice, so a provider's advance (e.g. Gudhal's 30%) can be paid before the final invoice exists.
- It is measured on the full deal value (qty × rate, never the proforma's `proformaAmount` lines): a ₹99,500 advance on a ₹1,99,000 deal is half paid.
- When a final invoice made from that proforma is sent (linked by `sourceProformaId`, `sourceId`, or a payment's `sourceProformaId`), the proforma's bills move onto it (`sourceInvoiceId`, `sourceInvoiceNumber`, note). Paid ones count as covered there, so nothing is raised twice. While that invoice is still Draft, the proforma keeps its bills.
- The Money out panel also shows on proformas.
