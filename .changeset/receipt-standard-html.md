---
'@tallyui/pos': minor
---

Export `DEFAULT_RECEIPT_HTML_TEMPLATE`, the built-in Standard receipt: a logicless HTML body over `receiptTemplateData` for a print dialog (a `ReceiptTemplate` with `engine: 'html'` and `dataModel: 'tallyui'`). It prints the same rows and labels as the thermal `DEFAULT_RECEIPT_TEMPLATES` bodies, without the QR code.
