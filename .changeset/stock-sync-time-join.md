---
'@tallyui/components': patch
'@tallyui/pos': patch
---

`formatStockSyncTime` (the catalogue's stock "as of" time and the parked-sales time) now formats a date and time from another day together with one `Intl.DateTimeFormat`, so the locale supplies its own joiner (Japanese `9月23日 16:05`) instead of a fixed `", "`. English and French output is unchanged. `createEscPosTransport`'s `format` option now also takes `locale`, which sets the default receipt date's language, as it already does for `encodeEscPos`.
