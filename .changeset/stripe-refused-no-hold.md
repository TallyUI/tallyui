---
"@tallyui/core": patch
"@tallyui/pos": patch
"@tallyui/components": patch
---

A store's `stripe_refused` with no payment intent now declines the card payment as not started instead of leaving it unknown.
