---
'@tallyui/components': patch
---

The short times in SyncStatus, TenderLedger, OrderSyncNotices and RegisterPicker (sync "since" sentences, leg times, Paid in full, a release's recorded time, Open since and the last closure's time) now follow the I18nProvider language, as the default dates do since the previous release, instead of the device locale. An `I18nProvider` with an empty `locale` no longer throws on mount: its fallback language is English.
