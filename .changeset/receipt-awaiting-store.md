---
"@tallyui/pos": minor
"@tallyui/components": minor
---

A receipt can now be marked as still waiting for the store to confirm it.

- `ReceiptConfig.awaitingStore` (`@tallyui/pos`) puts `awaitingStore: true` on the receipt. Every print path then starts with "Awaiting store · not yet confirmed": the HTML templates, store templates and ESC/POS. `encodeThermalTemplate` and `renderEscpos` take an `awaitingStore` option for printing a template straight to bytes.
- `Receipt` (`@tallyui/components`) takes the same flag as an `awaitingStore` prop.
