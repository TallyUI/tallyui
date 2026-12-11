---
'@tallyui/components': patch
---

`CashierSheet` and `HandoverSlip` now read their words from the components catalogue (`cashier_sheet.*`, `handover_slip.*`, plus the shared `common.close` and `switch_confirm.unsent_*` plurals), so a host's `I18nProvider` translates them. The English is unchanged. The internal `countLine` helper, which nothing else used, is removed. Tender names and the host's own values (names, times, closure labels) stay as the host passes them.
