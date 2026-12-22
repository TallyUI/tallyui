---
'@tallyui/primitives': minor
'@tallyui/components': patch
---

Clearing a Combobox or Select, including a product or order filter, now leaves no row marked as selected. Select shows its placeholder again when cleared.

If you pass `value={undefined}` without a `defaultValue` and do not store the pick, the control now stays empty, so leave out `value` to let it keep its own selection.
