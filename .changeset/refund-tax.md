---
"@tallyui/core": minor
"@tallyui/pos": minor
'@tallyui/components': minor
---

Add optional per-rate `taxLines` on `StoreOrderLine` and `StoreOrderCharge` (ADR-097).

Add `refundTaxOf`, a refund's tax by rate (ADR-097). Rows are apportioned by Sainte-Laguë over the cumulative refunded tax, so no refund records a negative rate. A shipping amount with no shipping lines, or outside what is left, records no tax (`undefined`).

`pos_refunds` moves to schema version 1 (ADR-097): a refund record can carry its tax by rate (`PosRefund.tax`), and `submitOrderRefund` takes an optional `tax`, recorded when an attempt is first written; a new envelope that replaces a rejected or unsent attempt records its own `tax`, or none.

The Z takes each till refund's tax off the rate it was charged at, in the session the refund was made (ADR-097). `breakdowns` gains `refunds_tax_minor`, `refunds_tax_unassigned_minor` (refund tax with no recorded rate, its own figure) and `refunds_tax_partial`; the Z document carries `refund_tax_note` (`REFUND_TAX_NOTE`) and `refund_tax_unassigned`, and the closure sheet shows the note. A session with no refunds is unchanged.

ClosureSheet shows REFUND_TAX_NOTE when a session's refund tax is not all by rate (ADR-097).

`RefundForm` takes optional `shippingLines` and `orderTaxLines` and calls `onConfirm(value, { tax })` with the refund's tax by rate (ADR-097), or `onConfirm(value, {})` when it records none; pass `tax` to `submitOrderRefund`. `RefundFormValue` is unchanged, and a one-argument `onConfirm` still works.
`lines` may carry each line's `taxLines`, which the refund's tax by rate reads.

**Upgrade notes**

- **Apps must switch.** Open the collection with `await addPosRefundCollection(db)`, which migrates a version-0 collection safely. `posRefundCollection()` now throws at start with an error naming `addPosRefundCollection`, because adding the collection with `addCollections` would run RxDB's own migration.
- **Storage is one-way.** Once a till has opened this version, `pos_refunds` is at schema version 1. Never roll an app back across this version.
