---
'@tallyui/pos': patch
---

Reopening a store order into the till now keeps the customer's tax IDs (`StoreOrder.customer.taxIds`) on the cart customer, so the re-sent order and the new receipt carry them. The list is cleaned the way `setCustomer` cleans a picked customer's. A list it would refuse makes the rebuild refuse with the `customer` reason.
