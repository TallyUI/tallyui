---
"@tallyui/connector-woocommerce": patch
---

An order read from WooCommerce now carries the tax IDs the store keeps on it, in `customer.taxIds`. `OrderCustomer` shows them on the opened order and a reprint of a store order prints them. A guest order that has tax IDs but no name and no email now has a `customer` instead of `null`.

A payment moved to another method in WCPOS ("Change tender") is now read as the one payment that stands. Before, the order view and the reprint also listed the first payment and its negative counter-row. The amounts add up to the same sum.
