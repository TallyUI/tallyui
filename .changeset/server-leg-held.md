---
'@tallyui/pos': minor
---

A server card leg whose outcome the driver cannot know (`PaymentStateUnknownError`) is held: `collectTerminalLeg` answers `held` and leaves the leg pending, with its payment intent recorded. `settleTerminalLeg` (Check payment) reads it once through `driver.settle` and records the settled answer. A leg that never settles is voided with `voidTender` after the cashier checks with the card provider (`SERVER_LEG_UNKNOWN`). `createServerTerminalDriver` follows ruling B: Cancel only sets a flag, each leg gets at most one cancel, and an unknown outcome rejects with `PaymentStateUnknownError` instead of resolving declined.
