---
'@tallyui/components': patch
---

CashTendered, ChangeDisplay, ReceiptPreview and OrderSummary: "Cash Tendered", "Change Due", the receipt line's "{name} x{quantity}", and Subtotal, Tax and Total now come from the components catalogue (3 new keys; `common.subtotal`, `common.tax` and `common.total` reused), so a locale can translate them. OrderSummary's `taxLabel` falls back to `common.tax` and a given label still wins. CashTendered's amount input now has the section label as its accessible name. The English is unchanged.
