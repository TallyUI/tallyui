---
"@tallyui/pos": minor
"@tallyui/components": minor
---

List the card and gateway payments of the store's order-pay page in the stored Z (WOO-ORDER-PAY). `payment_methods` holds each under its gateway's own key, such as `external:stripe`, with the gateway's title, and `period_sales_total_minor` includes it. Expected, counted and variance figures leave it out, because no one counts it at the till. While the session is open, `deriveDrawerTerms` returns these payments as `pageTenders`, and `sessionSalesMinor` includes them. Unsynced totals and the sales report count them too, and a page payment no longer sets `tax_includes_store_paid`.

A refund of a page payment comes off that payment's own line, as `refunds_minor` under the same key, and counts once in `period_refunds_total_minor`. It leaves the expected, counted and variance figures of every counted tender alone. A refund made in a later session is listed there. Cash handed out for a page payment, and any refund of page cash, still lowers the drawer.

The sales report and `takingsByMethod` name page cash `cash` and every other page payment `method:gateway`. The stored Z keeps a till tender under its method alone, such as `external`, so there a page payment always has its own line. The sales report and `takingsByMethod` key a till tender by its gateway too, so a till payment and a page payment taken with the same gateway, both `external:stripe`, are added up on one line.

`ClosureSheet` lists each of these methods by its gateway title with its sales and refunds, without counted, expected or variance lines. `RegisterSideLedger` adds them to Other tenders. A blind cashier sees neither.
