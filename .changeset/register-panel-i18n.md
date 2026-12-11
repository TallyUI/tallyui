---
'@tallyui/components': patch
---

`RegisterPanel`, the register side sheet, `RegisterColumn` and `RegisterBar` now read their words from the components catalogue (`register_panel.*`, `register_side.*`, `register_column.*`, `register_bar.*`, and the shared `register.paid_in`, `register.paid_out`, `register.no_sale` and `common.close_register`), so a host's `I18nProvider` translates them. The English is unchanged. The internal `describeSession` helper now takes the translate function as its first argument. Tender names, the register bar pill, error text, the movement sheet's labels and reasons, and the clock format stay English for now.
