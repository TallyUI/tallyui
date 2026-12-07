---
'@tallyui/pos': patch
---

At order.create 11+, `addTender` and `setTender` at tender now refuse with `ADDRESS_ZONE_UNKNOWN` a sale whose entered address the platform cannot place in a tax zone once nothing is captured and no payment is in motion (after a void or a failed card payment). Go back, Clear the address, then tender. Nothing changes while money is captured. (#1911)
