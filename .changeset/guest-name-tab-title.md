---
'@tallyui/components': patch
'@tallyui/pos': patch
---

A guest sale with a billing name is now named by it, as WCPOS v2 does. Its open-sale tab reads the billing first and last name instead of `Guest · …`, and so does its row in ParkedSales. CheckoutTitle names it by the billing name, then the shipping name, then the billing email, then Guest. `openSales` and `parkedOrderSummaries$` carry the new optional `billingName`, read from the sale's addresses. A sale with a customer still shows the customer's name.
