---
"@tallyui/pos": minor
"@tallyui/components": minor
---

A card payment that the till can't cancel no longer locks its sale. When a payment's provider has no reader driver on this till, when its driver can't cancel, or when the provider may be holding the money, nobody could settle the payment: the sale could only be parked, for ever.

A manager can now release such a payment. They look it up with the card provider and type what it shows; the till records who, when, why, the amount and the payment reference, and takes the payment off the sale. It cancels nothing and says so. When the driver can check a pending payment, the check comes first. When the provider says the money was taken and the till can't record it, the till remembers that answer on the sale, also when it comes after the sale was parked, and offers no such release.

For an app:

- Pass `approveRelease` to `Tender`, `TenderPane` or `Cart`'s `tenderLedger`. It is the app's own manager check. Without it the row says that only a manager can do this, and offers nothing.
- Attach a sink to `registerFactsLogger` that takes `warn` entries and throws when it can't keep one. The release is refused when the sink throws.
- Pass `methods` with the payment's method. On a till with a reader driver, a pending payment with a reference whose method is missing says so and gets no release. An `authorized` one can still be released.
- A till without a reader driver passes an empty registry as `drivers`, also in `Cart`'s `tenderLedger`.
- Show a finished order's `releasedPayments` to a manager with the new `releasedPayments` prop of `OrderDetail`. The list is never sent to the store, printed or counted in a total.

`useSale` has the new actions `releaseUncheckableLeg` and `noteTenderTaken`. The customer display goes back to the sale instead of showing "Declined" when a payment is released.

The till's order store moves to schema version 34. The migration changes no row, but it is one-way: an app rolled back to an older version doesn't see the orders stored at version 34.
