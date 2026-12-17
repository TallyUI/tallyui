---
"@tallyui/pos": minor
---

Restored card payments are checked with the store (#2466, second part, pos).

- **Lookup.** The new `useSale` option `restartLookup: { drivers, methods }` works with a driver that declares `capabilities.lookup`. The server terminal driver declares it when its client has `find`.
  - A restored pending card leg with no payment intent is looked up once when `resume()` ends, and again on each Check payment.
  - The answer is recorded intent first, then the store's amount, then the status.
  - The Release for "no charge found" opens only after the store cannot find the payment. Until then `voidRefusal` returns `restart_lookup_first`.
- **Amount.** A recheck that returns a different amount writes the new register fact `restart-leg-amount-changed` first, then sets the leg to the store's amount.
- **Over-capture.** When the store took more than the cash tendered can give back as change, `complete()` refuses with `SERVER_AMOUNT_OVER`. `releaseUncheckedLeg(id, { serverAmountDiffers: true })` then records a captured release and voids the leg locally. Ordinary cash change is unchanged.
- **Captured legs with no intent.** A captured UUID leg with no intent now needs a recheck. If the store cannot find it, it is released with `{ storeCannotFind: true }`.
- **New API.**
  - `restartRelease(id)` tells the UI which Release a leg takes.
  - New exports: `RESTART_LOOKUP_FIRST`, `SERVER_AMOUNT_OVER` and `RESTART_AMOUNT_NOT_RECORDED`.
- **Collect fix.** `collectTerminalLeg` now records a server intent before refusing an invalid amount.
- **Hosts that do not pass `restartLookup`** keep today's Release.
