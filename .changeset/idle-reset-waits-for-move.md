---
'@tallyui/pos': patch
---

A change to the tax settings, currency or default customer no longer resets the sale while a parked sale is being resumed, parked or switched. If the cart is still idle once the move finishes, the new sale starts then (#2509).
