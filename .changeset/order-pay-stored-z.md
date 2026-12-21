---
"@tallyui/pos": minor
"@tallyui/components": minor
---

List the card and gateway payments of the store's order-pay page in the stored Z (WOO-ORDER-PAY). `payment_methods` holds each under its gateway's own key, such as `external:stripe`, with the gateway's title, and `period_sales_total_minor` includes it. Expected, counted and variance figures leave it out, because no one counts it at the till. While the session is open, `deriveDrawerTerms` returns these payments as `pageTenders`, and `sessionSalesMinor` includes them. Unsynced totals and the sales report count them too, and a page payment no longer sets `tax_includes_store_paid`.

`ClosureSheet` lists each of these methods by its gateway title with its sales and refunds, without counted, expected or variance lines. `RegisterSideLedger` adds them to Other tenders. A blind cashier sees neither.
