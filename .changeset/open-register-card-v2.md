---
"@tallyui/components": minor
---

`OpenRegisterCard` opens a register the way WCPOS v2 does. The amount is a large figure, and the configured float and the last count are now chips ("€200.00 default float", "€570.10 last count"). The chip matching the amount shows as pressed. Above the button, the variance reads "Opening variance €370.10" instead of "€370.10 vs the expected float".

New opt-in props:
- `keypad`: shows a keypad whose first key replaces the suggested amount.
- `onLastClosure`: makes the new Last closure row (Last closure, then "Closure 1 · €570.10") a button with a chevron; without it the row is plain text.
- `onOpened(countedFloatMinor)`: lets a host show its own "Register open" toast.

A blind cashier sees no last-count chip and no closure cash. `RegisterColumn` forwards the three through a new `openCard` prop.

All of the card's copy now goes through the components catalogue (`register.*` keys). The field label is now "Cash in the drawer (€)", where it used to read "Cash in the drawer to start (€)".
