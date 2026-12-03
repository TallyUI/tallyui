---
'@tallyui/components': patch
---

`AddressFields` takes `disabled`: every part is read-only and the Country and State pickers do not open. `OrderEditForm` passes it under `locked`, so a locked form's billing and shipping parts are no longer editable.
