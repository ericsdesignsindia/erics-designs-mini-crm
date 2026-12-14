# Referral Commission Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Track the commission owed to referral partners, raise commission bills in step with client payments, and show it all on a Commissions page.

**Architecture:**
- A pure engine (`referral-engine.js`, UMD like outsourcing-engine.js) holds the rules and is unit-tested in Node.
- A UI module (`referral-commission.js`) wraps `render`, `persist` and `editVendorBill`, the same way outsourcing.js and outsourced-section.js do.
- Commission bills are ordinary `db.vendorBills` rows, so the existing Mark paid action records the expense.

**Tech Stack:** Plain browser JS (globals `db`, `view`, `draft`, `render`, `persist`, `totals`, `today`, `pageHeader`, `markVendorBillPaid`, `editVendorBill`, `financeCategories`), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-14-referral-commission-design.md`

## Global Constraints

- **Cash basis:** commission owed = full commission × min(1, paid / total). Nothing is owed before a payment.
- **Base:**
  - % deal: base = invoice subtotal − discount, before tax (`totals(doc).subtotal - totals(doc).discount`).
  - Fixed deal: base = the fixed value.
- **Which invoices count:** only `type === 'Invoice'`. Draft and Cancelled invoices produce no target.
- **Bill category:** the bill category is exactly `'Referral commission'`. Add it to `financeCategories`.
- **Currency:** a bill's currency is the invoice currency. INR and AED are never summed together.
- **Bill shape:**
  - Id: `rc-<invoiceId>-<n>`.
  - Flags: `autoReferral: true`, `sourceInvoiceId`, `sourceInvoiceNumber`, `partnerId`.
  - Must not set `providerKey`, so the outsourcing code ignores these bills.
- **Due date:** the latest client payment date + 7 days; today + 7 when no payment has a date.
- **Privacy:** never show commission on PDFs, Word files, WhatsApp texts or the portal. The UI is internal panels only.
- **Data shapes:**
  - `db.referralPartners`: `{ id, name, phone, note, defaultType, defaultValue }`.
  - `doc.referral` and `client.referral`: `{ partnerId, kind: 'client'|'vendor', type: 'percent'|'fixed', value }`.

## Review Focus

1. **A partner deleted while invoices point to them:** no new bills. Existing bills keep the stored vendor name. Deleting asks for confirmation and is refused while the partner has open bills.
2. **Overpayment (paid > total):** the ratio is capped at 1 and the bill is never more than the full commission.
3. **An invoice cancelled or reverted to Draft after a commission bill was paid:** the Paid bill stays as it is, and an open auto bill is removed.
4. **A bad deal value** (blank, negative, or % above 100): no target, and the panel says "Enter a valid commission".
5. **A partner or deal changed after a partial payout:** the remainder counts the settled bills (Paid auto plus detached) in the invoice currency, so the total paid never goes above the new target.

---

### Task 1: Commission engine

**Files:**
- Create: `referral-engine.js`
- Test: `tests/referral-engine.test.cjs`

**Interfaces:**
- Produces (`module.exports` in Node, `window.crmReferral` in the browser):
  - `CATEGORY = 'Referral commission'`
  - `validReferral(ref) -> boolean`: `partnerId` is a non-empty string; `type` is `'percent'` or `'fixed'`; `value` is a finite number; `0 < value <= 100` for percent and `> 0` for fixed.
  - `invoiceCommission(doc, totalsFn) -> { currency, base, full, ratio, earned } | null`: null when there is no valid `doc.referral`, or `doc` is not a counted invoice.
  - `syncCommissionBills(state, { today, totalsFn }) -> { created: Bill[], updated: {bill, from, fromCurrency, to}[], removed: Bill[] }`: mutates `state.vendorBills`. Bill vendor = partner name from `state.referralPartners`. A missing partner means no target.
  - `partnerSummary(state) -> [{ partnerId, partner, currency, earned, paid, due }]`, from bills with category `CATEGORY`. Sorted by currency, then partner.

- [ ] **Step 1: Write the failing tests in `tests/referral-engine.test.cjs`.** Use the `totals` helper and the `invoice()` factory style from `tests/outsourcing-engine.test.cjs`, with `referral: { partnerId: 'p1', kind: 'client', type: 'percent', value: 10 }` and `state.referralPartners = [{ id: 'p1', name: 'Ravi' }]`. Cases:
  - `percent base excludes tax`: items 10000, discount 10, tax 18 → `base 9000`, `full 900`.
  - `fixed deal scales with paid share`: fixed 5000, total 10000, paid 4000 → `earned 2000`.
  - `nothing before payment`: no payments → sync creates 0 bills.
  - `half paid creates bill`: percent 10 on 10000, paid 5000 → one bill with amount 500, category `'Referral commission'`, vendor `'Ravi'`, `autoReferral true`, id `'rc-inv1-1'`, due `'2026-11-28'` for payment date `'2026-11-21'`, and `providerKey` undefined.
  - `bill grows with next payment`: after paying 10000 in total, the same bill updates to 1000, and `updated[0].from === 500`.
  - `paid bill counts as covered`: mark the bill Paid at 500, then pay in full → a new open bill of 500 (`rc-inv1-2`).
  - `overpayment capped`: paid 12000 → amount 1000.
  - `cancelled invoice removes open bill, keeps paid`.
  - `invalid deal gives no target`: value 0, value 150 percent, value -5, type `'x'` → `invoiceCommission` returns null.
  - `deleted partner creates no bill`.
  - `detached bill counts as covered`: a bill with `sourceInvoiceId` and category `CATEGORY` but no `autoReferral`, amount 300, plus target 500 → open auto bill 200.
  - `AED invoice bills in AED`.
  - `ignores outsourcing bills`: a `vendorBills` row with `providerKey` and category `'Outsourced services'` is untouched.
  - `partnerSummary splits currency`: INR and AED bills for p1 → two rows, with `paid` and `due` correct.
- [ ] **Step 2: Run** `node --test tests/referral-engine.test.cjs`. Expected: FAIL (cannot find module).
- [ ] **Step 3: Implement `referral-engine.js`.** Mirror the structure of `syncProviderBills` in outsourcing-engine.js, with one key per invoice (no per-provider loop):
  - covered = sum of settled bills (Paid auto, or `!autoReferral`) with this `sourceInvoiceId` and `CATEGORY` in the invoice currency;
  - remaining = round2(earned − covered);
  - keep the first open auto bill and remove duplicates;
  - update, create or remove that bill by `remaining > 0.009`.
- [ ] **Step 4: Run** `node --test tests/referral-engine.test.cjs`. Expected: all pass.
- [ ] **Step 5: Commit** `referral-engine.js` and `tests/referral-engine.test.cjs`.

### Task 2: Editor panel, bill sync on save, Commissions page

**Files:**
- Create: `referral-commission.js`
- Modify: `classic.html` and `index.html` (script tags after `outsourced-section.js`, with `?v=20261214-referral-r1`), `scripts/sync-dist.cjs` (list both new files), `fernly-theme.js` (`NAV_SVG['Commissions']`), `fernly-ui.css` (panel and table styles under the Fernly prefix only if the existing `.outsourcing-*` classes don't cover them)
- Test: `tests/referral-commission.test.cjs`

**Interfaces:**
- Consumes: `window.crmReferral` from Task 1.
- Produces: `window.crmReferralUi = { panelHtml, pageHtml }` (pure string builders, so they can be tested).

- [ ] **Step 1: Write the failing tests.** Wiring tests, in the style of `tests/outsourced-section.test.cjs`:
  - `classic.html` and `index.html` load `referral-engine.js` before `referral-commission.js`, and both come before `fernly-theme.js`;
  - `scripts/sync-dist.cjs` lists both files;
  - `referral-commission.js` pushes `'Referral commission'` into `financeCategories`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `referral-commission.js`.**
  - **Editor panel** `#referralPanel`, shown only for an open draft with `type === 'Invoice'`, appended after `#outsourcingPanel`:
    - fields: partner `<select>` (blank = none), reason select (Brought the client / Introduced a vendor), deal select (% of invoice before tax / Fixed amount), value input, "Use for this client's next invoices" checkbox;
    - picking a partner fills in its default deal;
    - a live line reads "Commission ₹900.00 · owed so far ₹450.00", or "Enter a valid commission";
    - an empty partner deletes `doc.referral`;
    - a new invoice (no `doc.referral`, not yet saved) whose client has `client.referral` starts from that.
  - **Persist hook:** run `syncCommissionBills(db, { today: today(), totalsFn: totals })` inside `persist`, and toast messages the same way outsourcing.js does. When the "next invoices" box is ticked, save `client.referral` on the matching `db.clients` row (match by name, case-insensitive).
  - **`editVendorBill` wrapper:** detaches `autoReferral` bills after a confirm, same wording as the provider bills.
  - **Commissions view** (`VIEW = 'Commissions'`, nav button after `Outsourced`, also added to the More groups):
    - header "Referral commission.";
    - Partners panel with + Partner; each row has Edit and Delete. A dialog edits name, phone, note, default type and value. Delete needs a confirm and is blocked while the partner has open bills;
    - Partner summary table from `partnerSummary`;
    - Open commission bills, each with `markVendorBillPaid`;
    - Invoices with commission: number, client, partner, base, full, client paid %, earned.
- [ ] **Step 4: Run** `node --test tests/*.test.cjs`. Expected: 1 known failure only (client-process-service-billing).
- [ ] **Step 5: Run** `npm run build:dist`, then commit.

### Task 3: Live check

- [ ] **Step 1: Inject on the signed-in live page.** Load the branch files from raw.githubusercontent and eval them. Open an existing invoice, pick a partner and check the panel figures. Close without saving. Open Commissions and check that it renders, in light, dark and phone views. Do not save test data to the live workspace.
- [ ] **Step 2: Ask the user before merging and deploying.** After a merge, bump the `?v=` strings (see the memory note on the Windows app).
