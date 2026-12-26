---
'@tallyui/components': minor
---

`Cart` takes three more permissions, all on by default: `canDiscount`, `canEditChargeAmount` and `canEditTax`. Off, the cashier gets no way to give or remove a discount, cannot change the amount of a fee or shipping charge, or cannot change a charge's tax. `ChargeForm` takes `amountReadOnly` and `taxReadOnly`, and `DiscountChips` shows plain badges without `onRemove`.
