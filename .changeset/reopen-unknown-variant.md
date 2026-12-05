---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A sale refused with `unknown_variant` can now be reopened (`REOPENABLE_CODES`). As with `coupon_invalid` and `total_mismatch`, neither `requeue()` nor Retry resends it. The Needs attention message tells the cashier to reopen the sale, take the missing item off and sell it again.
