---
'@tallyui/components': patch
'@tallyui/primitives': patch
---

The phone `NavDrawer` is now a layer in the primitives layer stack, as WCPOS v2's drawer closes on back: Android's hardware back closes the open drawer and is consumed, and with the drawer closed it is left to the app. While a dialog or popover is open above the drawer, Escape and back close only that overlay, and Tab stays inside it instead of being pulled back to the drawer.

`@tallyui/primitives` now exports `useEscapeDismiss` and `useFocusTrap`, the hooks its own Dialog and Popover use, so components outside the package can join the same layer stack.
