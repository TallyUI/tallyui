---
'@tallyui/core': minor
'@tallyui/pos': patch
'@tallyui/connector-woocommerce': patch
---

If the store repeatedly asks for sign-in while recording payments on an order it already has, the till now prompts the cashier to sign in again. The sale stays pending and the till keeps trying to record the payments. A refused `pay` outcome can carry `signIn: true` when the store refused the login and not the order.
