---
'@tallyui/components': patch
---

RefundForm: a matching ready store quote now lifts the local pricing refusals (a refused unrounded basis, a basis with a remainder share, missing sold figures, a malformed remainder share), so the store's figure can be confirmed (#2744). The shipping cap, nothing chosen, the reason, the own-payment-only cash rounding refusal and the offline guard still apply. Without a matching ready quote nothing changes.
