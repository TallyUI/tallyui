---
"@tallyui/components": patch
---

Six slots no longer draw an empty wrapper when given a value that draws nothing (an empty array or fragment, and for some also `0`, `''` or `true`): `Receipt` `footerSlot` (no dashed rule), `OrderNoteSheet` `actions` (no footer row or actions box), `ProductFilterBar` `accessory`, `RegisterPanel` `notices` (no notices container, and no longer keeps the panel showing with no session or closure), `SalesFiltersBar` `actions` and `SettingsGroup` `children` (no empty card). Each now tests its slot with the same rule as the other hosts. A slot that draws looks and behaves as before, and its neighbours keep their place when it goes empty and comes back.
