---
'@tallyui/components': minor
'@tallyui/primitives': patch
---

`SelectContent` and `ContextMenuContent` now close on a press outside the list, as `DropdownMenuContent` does and as anchored menus do in WCPOS v2.

- **Overlay:** each one renders a transparent overlay under the list by default. The first press outside only closes the list; it does not reach the control underneath. A Select or ContextMenu inside a Dialog closes and leaves the Dialog open.
- **New props:** pass `overlay={false}` to let presses through, and `overlayTestID` to name the overlay.
- **Escape:** the `ContextMenu` primitive's `Content` and `SubContent` now close on Escape, one layer at a time. `Content` honours `onEscapeKeyDown`, so calling `preventDefault()` keeps it open.
