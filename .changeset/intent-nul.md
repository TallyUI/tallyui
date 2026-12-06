---
'@tallyui/pos': patch
---

A server leg's payment intent containing a NUL is refused where it is recorded, restored or finalized, so the leg goes on without an intent instead of the order being refused at sync (#1823).
