---
'@tallyui/core': minor
'@tallyui/components': minor
---

`order.refund` v2 adds optional signed `cashRoundingMinor` on the refund that takes every line's whole remaining quantity. `refundPayloadErrors` takes a version (default 1). Set `RefundForm`'s `refundVersion` to 2 when the server advertises support to return rounding separately from goodwill; the default still folds rounding into `adjustmentMinor`.
