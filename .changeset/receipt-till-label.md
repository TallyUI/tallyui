---
'@tallyui/pos': minor
---

A till (API-key) session's receipt now labels its cashier row `Till` instead of `Cashier` (#2055). Pass `cashierKind: 'till'` in `ReceiptConfig` when `cashier` holds the till's name; `buildReceiptData` and both reprint builders copy it to `header.cashierKind`, and `receiptTemplateData` gives templates a new `cashierLabel` field (`'Till'` or `'Cashier'`) that the default HTML and thermal templates and `encodeEscPos` print. Without `cashierKind`, or with `'staff'`, receipts print exactly as before. A TallyUI-model store template that prints the literal word `Cashier` can switch to `{{cashierLabel}}`; WCPOS-model templates do not have it yet (#2063).
