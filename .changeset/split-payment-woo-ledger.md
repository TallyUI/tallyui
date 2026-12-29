---
'@tallyui/connector-woocommerce': patch
'@tallyui/core': patch
'@tallyui/pos': patch
---

A sale paid with several payments is accepted by a WCPOS 2.0 store. The connector refused it after the money was taken, and `multiplePayments` was false there; it is now true, so an app that hides split payment by it will show it. A store whose price decimals are fewer than its currency's (US dollars at 0, for example) rounds each payment, so `multiplePayments` stays false there and a split it cannot keep is refused before an order is made.
