---
'@tallyui/connector-medusa': minor
---

`productEdit` on `createMedusaAdminUserConnector` now edits a product's name, status and categories, and a variant's SKU, beside the base price and barcode it already edited.

A target with only a `productId` now reads and writes the product itself. Before, it answered `null`. A target with a `variantId` edits that variant's base price, SKU and barcode, and never the name, status or categories.

Medusa's own text is shown when it refuses a duplicate SKU. Choosing a category that was deleted while the edit was open is refused with "One of these categories is no longer in the store." When a category the product was in is deleted, the edit is a conflict. When a chosen category is deleted in the moment between the last check and the write, the store should save the other categories without it, and the edit is reported as not confirmed.

Categories are read-only, with the reason in the snapshot's `readOnly`, in a store with more than 2,000 of them and for a store account that may not read them. The name and status can still be edited then.
