---
'@tallyui/pos': patch
---

A void now re-runs the cash rounding that depended on the voided leg, so a sale closes with one rounding entry in range instead of stacking a stale write-off with a new settle (ADR-094 item 8, #1477).
