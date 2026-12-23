---
'@tallyui/pos': minor
'@tallyui/components': minor
---

Built-in receipts now show the regular unit price and line savings on sale items, plus Total saved when known and positive, on first prints and reprints.

The new optional fields are `ReceiptLineItem.savings` (`regularUnitPriceMinor`, `savedMinor`), `ReceiptData.totals.totalSavedMinor`, `ReceiptTemplateLine.savings` (`regularPrice`, `saved`) and `ReceiptTemplateData.totalSaved`. A host's own template prints as before.

A WCPOS-style receipt no longer fails when a line sold in a decimal quantity comes to a fraction of a cent.
