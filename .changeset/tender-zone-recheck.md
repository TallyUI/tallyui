---
'@tallyui/pos': patch
---

At order.create 11+, `addTender`, `setTender` and `complete()` now refuse with `ADDRESS_ZONE_UNKNOWN` a sale whose entered address the platform cannot place in a tax zone once no money that survives Back is captured and no payment is in motion: after a void or a failed card payment at tender, or with only a pre-filled tender amount, at tender or in the cart. Go back (or remove the pre-filled payment), Clear the address, then tender. Nothing changes while money is captured. (#1911)
