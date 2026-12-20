---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/components': patch
'@tallyui/connector-woocommerce': patch
'@tallyui/connector-medusa': patch
'@tallyui/connector-vendure': patch
---

A refused product edit now says why. `ProductEditResult`'s `refused` result takes an optional `reason`, and `ProductEditNotice` carries the result's `message` and `reason`. The products screen shows "The sale price must be lower than the regular price. Nothing was saved." when the reason is `sale_not_below_regular`, which the WooCommerce connector now sends, and shows the connector's own message for any other `invalid` refusal. A refusal with no message reads as before. Medusa and Vendure no longer pass on the server's HTTP 400 text, so those refusals show the generic sentence, Vendure limits its plugin's refusal message to 200 characters, and the screen treats a blank message as missing.
