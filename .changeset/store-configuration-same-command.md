---
'@tallyui/pos': patch
---

A sale the store refused with `store_configuration`, `unsupported_currency` or `unsupported_tax_mode` is resent under its own command id and payload version once the store is fixed, and a retry clears its handled mark so a second refusal shows again (ADR-038, #1741).
