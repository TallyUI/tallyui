---
'@tallyui/pos': minor
---

resolvePartialLeg resolves an under-charged terminal leg on a cashier's press: void on the reader (new optional PaymentDriver.void) or a cashier-confirmed refund. The partial keeps who resolved it and when; a leg that had a partial is never removed, and the sale cannot be closed while one is unresolved.
