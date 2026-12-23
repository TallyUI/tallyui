---
'@tallyui/connector-medusa': minor
---

`productEdit` on `createMedusaAdminUserConnector` now edits a product's name, status and categories, and a variant's SKU, beside the base price and barcode it already edited.

A target with only a `productId` now reads and writes the product itself. Before, it answered `null`. A target with a `variantId` edits that variant's base price, SKU and barcode, and never the name, status or categories.

Medusa's own text is shown when it refuses a duplicate SKU. A category that was deleted while the edit was open is refused with "One of these categories is no longer in the store." A store with more than 5,000 categories keeps them read-only, with the reason in the snapshot's `readOnly`.
