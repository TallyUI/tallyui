---
'@tallyui/components': patch
---

CustomersList `actions`, SettingsRow `action`, the filter pill icon and Catalogue `statusAccessory` that draw nothing (an empty array or fragment, a boolean, `''`, `0`) no longer leave an empty wrapper, and a `0` beside the catalogue status text no longer reaches the row.
