---
'@tallyui/components': patch
---

Dates and times that ClosureList, SessionCard, ClosurePanel, CustomersList, Receipt, OrdersList, RegisterPicker, RegisterPanel, ProductStockBadge and CustomerDisplaySettings format by default now follow the I18nProvider language (the store's locale), as v2's do, instead of the device locale. An app's own `formatDate`, `formatCreated` or `formatTime` still replaces the default. A language that Intl rejects, such as `pt_PT_ao90`, now falls back to its base language (`pt`) before English. Day-month labels use plain day numbers as v2 does (Japanese `11 9月`, not `11日 9月`), and a calendar day's accessible name keeps v2's order (`Wednesday 4 November 2026`).
