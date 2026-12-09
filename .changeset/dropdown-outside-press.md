---
'@tallyui/components': minor
---

Every `DropdownMenuContent` now closes on a press outside the menu, as anchored menus do in WCPOS v2. The transparent overlay from #2025 is now on by default, not only when `overlayTestID` is passed. This covers the printer row and barcode source menus in settings, which used to stay open. The first press outside only closes the menu: it does not reach the control underneath. A menu inside a Dialog closes and leaves the Dialog open. Pass `overlay={false}` to keep the old pass-through behaviour. `overlayTestID` now only names the overlay.
