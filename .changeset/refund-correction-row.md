---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/components': minor
---

A dated refund row with a negative amount and no kind is no longer counted, so apps that pass these rows directly must use their connector's mapper or send positive amounts. A row with `kind: 'correction'` and a zero or negative amount takes back a failed refund on the day the store records the correction. The correction needs an id of its own, and a store must send it only to apps on this version or later, because an older one counts it as a second refund.
