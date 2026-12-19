---
'@tallyui/components': patch
---

`ProductEditSheet` draws no foot for a `footer` of `0`, `''` or `true`, as for `null` or `false`; before, `0` and `''` drew the ruled foot around a bare string.
