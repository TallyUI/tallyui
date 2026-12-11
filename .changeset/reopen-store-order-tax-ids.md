---
'@tallyui/pos': patch
---

Reopening a store order into the till now keeps the customer's tax IDs (`StoreOrder.customer.taxIds`) on the cart customer, so the re-sent order and the new receipt carry them. The list is cleaned the same way `setCustomer` cleans a picked customer's list.

If the cleaning refuses the list, the order still reopens: the cart keeps the customer without tax IDs. `reopenStoreOrder`'s `reopened` outcome then carries `taxIdsDropped` (`REOPEN_TAX_IDS_DROPPED`, newly exported) for the app to show the cashier.
