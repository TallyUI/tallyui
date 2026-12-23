---
'@tallyui/pos': minor
---

The X report and the hand-over slip can print the same line per payment method as the Z would if the session closed at that moment, including money paid on the store's payment page. `useRegisterSession` returns `paymentMethods` in minor units. Pass it to `createClosureContext` for an X report and to `handoverSlip`. A blind hand-over slip carries no payment lines. Leave `paymentMethods` out of an X report printed for a blind cashier. A page payment by card that is not yet booked to the open session is on the Z, which books it first, but not on these lines.
