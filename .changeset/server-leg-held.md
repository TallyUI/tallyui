---
'@tallyui/pos': minor
---

A server card leg whose outcome the driver cannot know (`PaymentStateUnknownError`) is held: `collectTerminalLeg` answers `held` and leaves the leg pending, with its payment intent recorded. `settleTerminalLeg` (Check payment) reads it once through `driver.settle` and records the settled answer. A leg that never settles is voided with `voidTender` after the cashier checks with the card provider (`SERVER_LEG_UNKNOWN`). `createServerTerminalDriver` follows ruling B: Cancel only sets a flag, each leg gets at most one cancel, and an unknown outcome rejects with `PaymentStateUnknownError` instead of resolving declined.

A server leg whose cancel threw or answered cancelled is capture-barred and is never recorded captured; Check payment can only settle it to voided or failed. `settleTerminalLeg` takes the held `leg` instead of `legId` and `paymentIntentId`, and refuses a leg that is not held.

`useSale` exposes `settleTerminalLeg({ driver, method, legId, transport })`, Check payment on the leg as it is now in the sale.
