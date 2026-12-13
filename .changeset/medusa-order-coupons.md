---
'@tallyui/connector-medusa': minor
'@tallyui/pos': patch
---

Medusa store orders now list their promotion codes. `toMedusaStoreOrder` fills `coupons` from the item and shipping-method promotion adjustments (`ORDER_FIELDS` now selects `*items.adjustments` and `*shipping_methods.adjustments`), with one entry per code. Each line's discount and discount tax are shared between its codes in proportion to their amounts. An adjustment that is not tax-inclusive carries a net amount, so it is first scaled to gross by the line's own discount. The codes sum exactly to the order's `discountMinor` and `discountTaxMinor`, so a reprint lists each code with its own amount. An adjustment without a code still takes its share of the rounding but is not listed.

Reopening an order with a coupon is still refused. The refusal now tells the cashier why: the till cannot apply a coupon again when it reopens an order, so the change has to be made in the store.
