---
'@tallyui/connector-medusa': patch
---

Store orders read from Medusa carry the customer's tax IDs the sale was made with (`customer.taxIds`, from the order's `metadata.tally_customer_tax_ids`); a malformed entry is ignored.
