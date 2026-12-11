---
'@tallyui/components': minor
---

`SyncStatus` now reads every line it shows or speaks from the `components` catalogue (`sync_status.*`), so a till in another language shows the waiting counts, the sending and retrying lines, the refused and missing-store sentences, and the product pull notices in that language (ADR-102, #2014). Counts use the catalogue's plural forms. The default `pluginName` is now the catalogue's `sync_status.default_plugin_name`, and a passed `pluginName` still wins. The internal `sinceText` helper is gone: the "since about" wording now lives in its own keys. With no `I18nProvider`, the English is unchanged.
