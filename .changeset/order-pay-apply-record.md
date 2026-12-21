---
"@tallyui/pos": minor
---

Record what the store's order-pay page took on its sale (WOO-ORDER-PAY). `applyOrderPayRecord` adds one payment per store payment, once per attempt, and never to an order that already holds a payment. The page's payments carry no session: they count in their order's, so the caller stamps the order with `stampSession` first, and a session that is not the open one is refused. With no session open, the cash is held (`heldOrderPayCashMinor`) until `bookHeldOrderPay` stamps the sale with the next session. The page's card and gateway payments stay out of expected cash; `takingsByMethod` counts them when the sale has a session, and the stored Z does not show them yet. When the store's total differs from the sale's, nothing is recorded, and `orderPayBlocksCompletion` stays true until a store read clears the mark and the sale's total equals the store's.
