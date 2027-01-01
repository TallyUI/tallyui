---
"@tallyui/pos": patch
---

A parked sale remembers that new store settings took its discount or coupon off.

The notice "The store's settings changed, so the discount on this sale was removed. Check the sale before taking payment." was lost when the sale was parked and resumed, or when the till was opened again, so another cashier could take payment without the word. Now the stored copy of the sale carries it, and it shows until it is dismissed or the sale ends. No total changes, and no stored schema.
