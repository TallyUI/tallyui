---
"@tallyui/components": minor
---

`OpenSaleTabs` takes `ageWarningAfterMs`, the same threshold as `OpenSalesList`'s (default one hour), so a host can set one threshold for both. `OpenSalesList`'s child test ids derive from its `testID`, as `RecordTabs`' do; without one they stay `open-sales-close`, `open-sales-row-<id>` and so on.
