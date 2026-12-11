---
'@tallyui/components': minor
---

The orders list reads the store's warnings on a sale from the `components` catalogue (ADR-102, #2014). These are the sold-without-stock, tax-rate, guest-sale, figures and line-figures lines, the card-payment capture lines, and the rounding-bridge and total lines. With this, every sync notice the orders list shows is in the catalogue. The figure labels reuse `common.subtotal` and `common.discount`, plus a new `common.tax`; a field id the till does not know is still shown raw. Amounts, rates and counts are formatted in code and passed as named values; each key is one whole sentence. With no `I18nProvider` the English is unchanged, except that an undefined value (a stock line whose variant is not on the sale) now renders empty, not as `undefined`.
