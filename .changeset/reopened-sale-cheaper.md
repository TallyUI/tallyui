---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A sale the store refused with `coupon_invalid` or `total_mismatch` can be finished after a reopen makes it cheaper. Before, a card sale stopped at "finalize: change exceeds cash". The overpayment goes back as cash first, then on a payment whose method allows a part refund, recorded once as "Refund owed" on the receipt, in Orders and on the Z. When no payment can take it back, `complete()` and `TenderPane` say so with the amount and what to do. When the sale can't be finished, it can be discarded with the pay-back; for these two codes the discard also records a captured card reader payment, or a method the till can't refund, as owed. A person makes that refund with the payment provider: the till neither makes nor checks it. A sale that was completed after its register session closed can't be finished or discarded once it is cheaper, unless its own session is still open, cash included: `complete()` and the discard answer with the new `overpaidLateSale` sentence. A reopened payment that has no session of its own now keeps the session of its refused order. On a till without register sessions the finish, the discard and the reader payment's cancel and release work without one.

`reopenRefusedOrder` takes `paymentMethods`. A host whose store rounds cash must pass the till's methods, or a cheaper sale keeps its old rounding and `complete()` refuses it. `OrdersList` takes `paymentMethods` too, and then names the method of an owed refund the till doesn't know. On a receipt such a method is named by its id. `useSale` adds `readerPaymentTaken()`.

`complete()` now looks for an order that already finished a reopened sale before it checks the session, the cash rounding and the pay-back. Before, such a copy could ask the cashier to cancel or refund a payment that the finished order holds.
