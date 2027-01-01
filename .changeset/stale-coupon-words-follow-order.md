---
"@tallyui/components": patch
"@tallyui/pos": patch
---

The advice to reopen a sale without its coupon goes away when another order turns out to have finished that sale.

The sentence "The sale changed after the store refused its coupon ... Reopen the sale without the coupon to take payment" could stay on the till when the other order was found after Pay, Complete or a card reader had already shown it. Now `useSale`'s `error` gives the finished sale's own sentence as soon as that order is found, and a reader that was not asked says the sale was finished as another order. Nothing that was refused is allowed now, and every other message stays as it was.
