---
'@tallyui/pos': patch
---

The Z report subtracts cash rounding handed back by an applied `order.refund` v2 from `breakdowns.cash_rounding_minor` in the session that counted the refund. The refund total remains the cash handed back; v1 refunds are unchanged.
