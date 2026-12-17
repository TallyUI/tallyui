---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A sale holding a server card payment now survives a till restart (#1357, U3 c). A same-session live draft whose server card legs are whole, with no partial, is resumed like a till-only draft. A partial server leg or a device leg still demotes the draft to an unfinished parked sale.

- **A restored captured leg with a payment intent** stays captured and counted, and is listed in `sale.restartLegs.recheck`. `complete()` refuses with `RESTART_PAYMENT_UNCHECKED` until a `settleTerminalLeg` re-read settles it: an authorized or captured answer clears the mark, and a declined or cancelled one voids the leg. If that session's Z was already closed with the leg counted, a `restart-leg-reversed-after-close` register fact is written first. A failed write refuses with `RESTART_REVERSAL_NOT_RECORDED`.
- **A restored pending leg with no payment intent** counts nothing and is listed in `sale.restartLegs.unknown`. `voidRefusal` gives `'restart_unchecked'` for it. Its exit is `sale.releaseUncheckedLeg(paymentId, { noChargeFound: true })`, which writes a `restart-leg-released` fact before voiding. A failed write refuses with `RESTART_RELEASE_NOT_RECORDED`.
- **The marks** travel with a parked sale.

`useSale` writes the live draft ahead of the first card collect, and again when the driver reports a payment intent: The driver's `CollectInput` gains `onIntent`, and the sale port that `collectTerminalLeg` takes gains `beforeCollect`, awaited with a time cap. A failed write never blocks the payment.

`Cart` shows a notice that can't be dismissed and lists each restored card payment. `TenderLedger` offers Check payment on a leg to re-read. On an unchecked leg it offers Release payment, behind a confirm that shows the leg's amount and recorded time, with a tick box the cashier must set before Release is enabled.
