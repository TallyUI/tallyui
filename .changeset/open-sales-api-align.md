---
"@tallyui/components": minor
---

`OpenSaleTabs` takes `ageWarningAfterMs`, the same threshold as `OpenSalesList`'s (default one hour), so the tabs and the list warn about the same sales. `OpenSalesList`'s child test ids derive from its `testID`, as `RecordTabs`' do; without one they stay `open-sales-close`, `open-sales-row-<id>` and so on.
