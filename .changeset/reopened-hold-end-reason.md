---
'@tallyui/pos': minor
---

When a reopened sale's card hold ends, the payment now records whether the provider cancelled it or the till released it. Use `readHoldEndReason` to read the distinction; older ended holds read as `cancelled`.
