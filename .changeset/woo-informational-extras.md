---
'@tallyui/connector-woocommerce': minor
---

Stock WCPOS 2.0.7+ stores with exclusive prices now accept order.create 12 and save the customer's tax ids, order custom fields and edited catalogue SKUs. An edited SKU is stored as hidden `_sku` line meta, so WCPOS receipts and emails still print the catalogue SKU.
