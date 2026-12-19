---
'@tallyui/connector-medusa': patch
---

The Medusa connector's `listOrders` finds an order by a scanned EAN-13 or an all-digit SKU: from MedusaPOS plugin contract 26, an all-digit search of 7 or more digits asks both the plugin's `GET /tally/v1/orders` (line items by SKU) and `GET /admin/orders?q=…` (phone, email), and returns their newest-first union with each order once and no `total`. 1-6 digit searches (display numbers), register filters and stores below contract 26 are unchanged.
