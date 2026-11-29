---
"@tallyui/pos": patch
---

`useProductEdit` stops waiting for the store after 15 seconds. A read ends with `read_failed`, a save ends with `unconfirmed`, and an answer that arrives later is ignored.
