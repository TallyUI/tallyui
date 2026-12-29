---
'@tallyui/connector-woocommerce': patch
---

When another plugin changed a customer's tax number to one that differs only by its country letters, such as 123456789 where the store lists DE123456789, the next save of the customer's tax numbers overwrote it without a word. The connector now gives that number as an unlisted one, so the cashier can be shown it, and refuses to save the tax numbers until it has been seen. The refusal names the numbers the store holds. A number the store lists under two types needs to be seen only once. A number that WCPOS itself wrote in another form is still not reported, and the numbers on an order compare as before.
