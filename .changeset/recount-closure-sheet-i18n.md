---
'@tallyui/components': patch
---

`RecountSheet` and `ClosureSheet` now read their words from the components catalogue (`recount_sheet.*`, `closure_sheet.*`, plus shared `register_count`, `closure_panel`, `register_panel` and `common` keys), so a host's `I18nProvider` translates them. A recount's error message, including each store refusal, now follows a language change while it is showing. The English is unchanged. Tender names, variance words, the store's tax and refund notes, and the closure's own values (approver, note, number) stay as they were.
