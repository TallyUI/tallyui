---
'@tallyui/pos': patch
---

A register's closing report waits for a sale that is on its way and names that register session, also when the store stops declaring `paymentSession` during that one request. Before, the report could reach the store first, and the payment was then in none of the store's reports.
