---
'@tallyui/connector-medusa': patch
---

`productEdit`: a product's name and status can be edited when Medusa leaves the categories out of the product because the store account may not read them. Before, the whole product was refused as an unexpected answer. The categories stay read-only, as they already were for such an account.
