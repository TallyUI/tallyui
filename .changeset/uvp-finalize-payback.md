---
'@tallyui/pos': minor
---

A reopened `unknown_variant` sale that is overpaid pays the difference back leg by leg at finalize: cash first, then external legs whose method allows a partial refund, each last leg first, and never a server-capture leg. Each cut leg records `paidBackMinor` and `paidBackKind` (pos_orders v29, identity migration) and the order records `refundDueMinor`. order.create sends each leg net and leaves out a leg paid back to 0. Every other sale is unchanged.
