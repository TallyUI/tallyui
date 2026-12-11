---
'@tallyui/components': patch
---

`TaxCalculationSettings` now reads its words from the components catalogue through the new `tax_settings.*` keys. This covers:
- the Calculation heading;
- the "Calculate tax based on" row and its three address options;
- the "Select tax based on" placeholder;
- the three read-only rows, with their Yes/No values, "Based on cart items" and the Standard class;
- "Set in WooCommerce".

Under a host's `I18nProvider` these follow the cashier's language. Shipping tax class names other than Standard come from the store and are shown as before. The English text is unchanged.
