---
"@tallyui/core": minor
"@tallyui/pos": minor
---

Add optional per-rate `taxLines` on `StoreOrderLine` and `StoreOrderCharge` (ADR-097).

Add `refundTaxOf`, a refund's tax by rate (ADR-097).

`pos_refunds` moves to schema version 1 (ADR-097): a refund record can carry its tax by rate (`PosRefund.tax`), and `submitOrderRefund` takes an optional `tax`, recorded on the first write only.

**Upgrade notes**

- **Apps must switch.** Open the collection with `await addPosRefundCollection(db)`, which migrates a version-0 collection safely. `posRefundCollection()` now throws at start with an error naming `addPosRefundCollection`, because adding the collection with `addCollections` would run RxDB's own migration.
- **Storage is one-way.** Once a till has opened this version, `pos_refunds` is at schema version 1. Never roll an app back across this version.
