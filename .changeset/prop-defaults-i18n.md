---
'@tallyui/components': patch
---

`LiveTabScreen`, `StoreSettingsChoiceScreen` and `ProductCard` now take their default text from the components catalogue (`live_tab.*`, `store_settings_choice.*`, `common.country`, `products.not_sold_here`), so an `I18nProvider` translates it. A text prop you pass is still shown as given, `title={null}` still hides the store settings heading, and English is unchanged.
