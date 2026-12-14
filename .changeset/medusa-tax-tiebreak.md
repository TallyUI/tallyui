---
'@tallyui/connector-medusa': patch
---

When two Medusa tax rates in the same tax region match a product at the same priority (two product rules on one product, two product-type rules on one type, or two country rates competing to be added to a combinable province rate), the till now picks the rate with the lowest id, as Medusa's tax module does (#2371). Before, it picked whichever rate the admin API listed first, which could tax the sale at a different rate from the Medusa order. Stores with no such ties see no change.
