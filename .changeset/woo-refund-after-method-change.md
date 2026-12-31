---
'@tallyui/connector-woocommerce': patch
---

WooCommerce: a refund on an order whose payment method was changed in WCPOS is read correctly when the first answer was lost or incomplete. Before, it could stay unconfirmed at the till, or the till could say the rest was owed on the old payment method: the changed payment was counted as still owed, or the payment that replaced it was not known.
