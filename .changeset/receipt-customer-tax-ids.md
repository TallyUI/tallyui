---
'@tallyui/pos': minor
'@tallyui/components': minor
---

Receipts print the customer's Tax IDs under the customer. `ReceiptData.header.customerTaxIds` carries them with a resolved label (the ID's own label, else the built-in label for its type, else "Tax ID"), present only when the sale's customer has at least one; the Standard receipt, the thermal and HTML templates, ESC/POS and the WCPOS receipt data print them. A reprint of the till's stored order prints the same IDs, including when they were never sent to the store. The customer display is not sent the tax IDs.
