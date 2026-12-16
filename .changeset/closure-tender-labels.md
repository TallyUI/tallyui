---
'@tallyui/pos': minor
---

`createClosureContext` takes `tenderLabels` (method id → display name); closure and X-report documents then use it for each tender's `label` and each payment-method row's `name`, as WCPOS does. Every payment-method row now carries `method` (the id), which is what an app should match a tender on, since `name` is a display name.
