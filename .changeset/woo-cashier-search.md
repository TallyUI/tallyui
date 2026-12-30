---
"@tallyui/core": minor
"@tallyui/connector-woocommerce": minor
---

A till can now list and search the people who may work at it, for example to fill the Cashier filter on the orders list. The new optional connector method is `searchCashiers(context, query, options?)`, and the WooCommerce connector has it. It lists a store's administrators, shop managers and cashiers by last name, a page at a time, with the store's count of all matches. A cashier's login can list them too, not only a manager's.

Each person comes with an id, a name and, when the account has one, an email. Addresses and tax numbers are never passed on. Medusa, Vendure and Shopify do not have the method yet, so an app shows no cashier search there.

New types: `StoreCashier` and `StoreCashierPage`.
