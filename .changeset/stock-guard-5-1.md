---
'@tallyui/pos': minor
---

Stock guard (PARITY 5-1), as in WCPOS v2. When the store's `preventOverselling` is on, `useSale().add` and `useSale().setQuantity` refuse a change that would sell more of a variant than its stock allows. The count covers every line of the variant, split lines included. Backorders `yes`/`notify` and the `backorder` status still sell, and a missing stock record refuses as "hasn't loaded on this device yet". The new option `stockFor(variantId)` gives the live stock; `add` falls back to the entry's own. `setQuantity` now returns its refusal (`string | null`) instead of `void`. Lowering or removing a line is never refused.
