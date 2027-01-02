---
'@tallyui/pos': minor
'@tallyui/components': minor
---

On a reopened sale whose payments were all taken before the reopening and cannot be cancelled on the till, a refused change now says "The payment on this sale was taken before it was reopened and can't be cancelled here. Finish the sale or park it." It used to say "Cancel the payment before changing the sale", and such a payment has no Cancel payment. What is refused has not changed. New export: `REOPENED_SALE_HAS_PAYMENT`. New text key: `pos_sale.reopened_sale_has_payment`.
