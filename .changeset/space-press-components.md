---
'@tallyui/primitives': patch
'@tallyui/components': patch
---

On web, Space now presses more focused controls (#2073, #2070):
- **Primitives:** the Select trigger opens, and the DropdownMenu and ContextMenu sub-menu triggers open their sub menu.
- **Components:** the PosLayout tabs, the ViewToggle segments, the CategoryNav chips, the CartFoot ⋮ menu items and the CustomerPicker Guest row.

A consumer's own `onKeyDown` on a primitive now runs before the built-in Space handler, and stops it by calling `preventDefault()`. Before this, the consumer's handler replaced the built-in one. A Space keypress that something else already default-prevented no longer presses.
