---
"@tallyui/pos": minor
"@tallyui/components": minor
---

When a sale paid on the store's order-pay page cannot be added to the register session that listed it at opening, the register says what to do and the Z says what is missing (WOO-ORDER-PAY). After five failed tries in a row, `RegisterPageSaleNotBookedError` names the store order and the way out: cancel it in the store, or close the register there. If a listed sale is not in the session's sales at the close, for example because the store cancelled it, the closure keeps its cash and order ids in `breakdowns.held_cash_not_in_sales`; `closureFigures` returns `heldCashNotInSales`, and `ClosureSheet` and the Z document show "Held at opening, not in these sales". Expected cash and the variance are unchanged. The 30 second booking retry stops once no listed sale is waiting.
