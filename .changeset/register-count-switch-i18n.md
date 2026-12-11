---
'@tallyui/components': patch
---

`RegisterCount`, `SwitchConfirm`, `RegisterOpenClose` and `RegisterSummary` now read their words from the catalogue (`register_count.*`, `switch_confirm.*`, `register_open_close.*`, `register_summary.*`, `common.close_register`), so a locale catalogue translates the count, close and switch screens. English is unchanged except `RegisterSummary`'s count line, which is now a proper plural: one row reads "1 transaction", not "1 transactions". `APPROVAL_REQUIRED_TEXT`, `varianceWord`, `tenderLabel` and `countLine` stay English for now.
