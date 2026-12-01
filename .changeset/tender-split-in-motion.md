---
'@tallyui/components': patch
---

Tender split with a payment in motion: the split plan now divides what Take can still pay (the balance less pending or authorized legs), and a leg in motion takes its plan row. The "After this payment" heading, the "N ways" tiles, the "n of N" label, the pre-typed share and the cash chips now all match the amount Take records. A leg that fails or is voided leaves the plan, and the remaining ways re-divide. With nothing in motion, behaviour is unchanged.
