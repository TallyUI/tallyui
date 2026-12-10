---
'@tallyui/connector-vendure': minor
---

The Vendure connector now implements `productEdit` (#2031) through the Vendure POS plugin's `GET` and `POST /tally/v1/products/:id/edit` routes. A till can change a product's name and status, and a variant's SKU, base price, stock on hand and stock tracking.

The plugin runs the compare-and-set in one locked transaction, and the connector passes its answer through. Sale price, collections and custom fields are never sent: core decides them from a fresh read, and since Vendure never offers them, a valid change is a conflict.

How the connector handles the plugin's answers:
- a 401 or 403 runs the same session check as the capability route;
- the plugin's own 404 reads `null` and is refused `not_found`;
- a 503 while the record is locked is a `CustomerServiceError`;
- a plugin without the routes fails the read.

This needs a Vendure POS plugin release with the product edit routes (vendurepos #785).
