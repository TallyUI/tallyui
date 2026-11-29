---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A void now re-runs the cash rounding that depended on the voided leg, so a sale closes with one rounding entry in range instead of stacking a stale write-off with a new settle. `cashVoidRefusal` takes the sale's `cashRoundingParts()` as an optional third argument and then also refuses the void that a later cash leg's pick still depends on; anything that holds a sale should pass it (ADR-094 item 8, #1477). The `OrderBuilder` interface gains a required `getCashRoundingParts()`: an app's own hand-typed `OrderBuilder` fake or mock must add it (builders from `createOrderBuilder`, `createOrderManager` and `restoreOrderDraft` already have it).

TenderLedger and Cancel payment pass the sale's rounding parts to the void refusal (#1477).
