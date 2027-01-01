---
'@tallyui/pos': minor
---

A payment stays in the session that took it when its sale is finished somewhere else.

A cashier takes 1.00 of a 4.00 sale in one session and parks the sale. It is finished on another register, or with register sessions switched off. Until now the 1.00 was in the first drawer but in no report: that report was 1.00 over, and the sales totals of the sessions were 1.00 short. Now the open-session panel and the closing report of the first session count the 1.00 in expected cash, takings by method and sales total. The session that finished the sale has the other 3.00, the number of sales, the tax and the discounts. A cash rounding goes with the payment it was made on.

**Figures a merchant sees change:** the sales total of a session can now be above zero with no sale counted in it, when the sale was finished elsewhere. Reports already stored are not changed.

**No way back:** the order store moves to schema version 40. An app that has opened it cannot go back to an older version on that device.

An app that calls `writeClosure` itself and passes its own orders can hand over the sales finished elsewhere as `otherSessionOrders`; without it the function reads only what it read before. An app that calls `takingsByMethod` has to pass those orders too, or the payment is missing from its figure.
