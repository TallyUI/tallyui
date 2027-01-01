---
"@tallyui/components": patch
---

`Cart`'s `approveReturn`: a yes writes nothing if the tax rates on the line changed while the manager was asked. Before, a parked sale resumed with a payment on it could go to the store's new rates when that payment was voided or failed, and the yes could then give back more than what was approved.
