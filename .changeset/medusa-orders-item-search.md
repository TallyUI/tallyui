---
'@tallyui/connector-medusa': patch
---

The Medusa connector's `listOrders` sends every search that is not all digits through the MedusaPOS plugin's `GET /tally/v1/orders` from plugin contract 26, where it also matches an order's line items by name or SKU, so an Orders search for a product finds the order without a register filter. Below contract 26, and without the plugin, searches stay on `GET /admin/orders?q=…`; 7+ digit searches (phone numbers) stay there at every contract (#2745).
