---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

A customer search takes a sort: `searchCustomers` and `searchCustomersPage` have a new option `sort`, in the shape `CustomersList` reports from its column heads. The WooCommerce connector sorts by first name, last name, email and creation date, with or without a search text, and names those fields in the new `customerSorts`. A connector without `customerSorts` ignores the option, so show no sort there.
