---
'@tallyui/pos': minor
---

`createOrderPayPush` gains `checkTender`: it reads a pushed sale's store order just before the till takes money, and answers `clear` only when that order is still waiting for the same total. A store that cannot be read refuses the tender.
