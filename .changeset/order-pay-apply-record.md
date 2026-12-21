---
"@tallyui/pos": minor
---

Record what the store's order-pay page took on its sale (WOO-ORDER-PAY). `applyOrderPayRecord` adds one payment per store payment, once per attempt, and never to an order that already holds a payment. Cash the page took counts in the session open when the till learns of it; with no session open it is held (`heldOrderPayCashMinor`) until `bookHeldOrderPayCash` books it to the next session. The page's card and gateway payments show in the Z's totals per method and stay out of expected cash. When the store's total differs from the sale's, nothing is recorded, and `orderPayBlocksCompletion` stays true until a store read brings the store's figures.
