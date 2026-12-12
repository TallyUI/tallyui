---
'@tallyui/components': patch
---

`CustomerDisplayScreen`'s payment card reads the order of its Tendered, Change and Refund due lines and the paid-back lines of a completed sale from `customer_display.label_amount`, and the `Tender` pane's "· Total" suffix reads from `pos_checkout.total_after_tendered`, so a locale can reorder them. The suffix keeps its `common.total` word, so a locale that already translates Total keeps it. Store overrides in `DisplayConfig.i18n` still replace the labels. `CartLine` and the customer display's item list read each line attribute from `common.attribute_value`. The English text is unchanged.
