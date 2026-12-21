---
'@tallyui/components': patch
---

`ChargeForm` now accepts `false` from `onApply` when the host declines a charge silently. The form stays open, keeps the entered values and clears any earlier refusal.
