---
'@tallyui/components': patch
---

`CustomerDisplayScreen` reads its built-in copy from the components catalogue (`customer_display.*`), so an `I18nProvider` translates it. That copy is the welcome, the item list, the totals and the payment card. A store's `config.i18n` still overrides each word first, under the same key names. English with no provider is unchanged.
