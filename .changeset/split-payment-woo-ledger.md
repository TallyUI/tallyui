---
'@tallyui/connector-woocommerce': patch
'@tallyui/core': patch
---

A sale paid with several payments is accepted by a WCPOS 2.0 store. The connector refused it after the money was taken, and `multiplePayments` was false there; it is now true, so an app that hides split payment by it will show it.
