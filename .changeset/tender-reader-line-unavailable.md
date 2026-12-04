---
'@tallyui/components': patch
---

TenderPane: the reader line above the keypad is now disabled while the selected card-reader driver reports itself unavailable, as v2 does, so it no longer starts a reconnect or offers the reader-settings link for a driver that cannot be used. A provider-owned (`sdk_ui`) sign-in still keeps the line enabled.
