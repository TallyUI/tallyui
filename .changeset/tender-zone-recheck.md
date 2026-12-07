---
'@tallyui/pos': patch
---

At order.create 11+, `addTender`, `setTender` and `complete()` at tender now refuse with `ADDRESS_ZONE_UNKNOWN` a sale whose entered address the platform cannot place in a tax zone once no money that survives Back is captured and no payment is in motion (after a void, a failed card payment, or with only the pre-filled tender amount). Go back, Clear the address, then tender. Nothing changes while money is captured. (#1911)
