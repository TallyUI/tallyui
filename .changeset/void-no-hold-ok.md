---
'@tallyui/pos': patch
---

The server-terminal driver's `void()` now answers `{ ok: true }` when the cancel answer proves no hold is on the card: ok `cancelled` or `declined`, or the refusals `payment_cancelled` and `unknown_payment` (the same answers ruling B's one mapping settles as cancelled or declined). A held leg whose payment is already gone is no longer reported as "couldn't void it" (#1889 follow-up).
