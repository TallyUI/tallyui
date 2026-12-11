---
'@tallyui/components': patch
---

A long customer name in the `CustomerDropdown` chip now truncates to one line when space is short: in a narrow cart column, or in a row beside other controls, such as v2's cart head with its add-customer +. The "Customer" label, the avatar and the address pin keep their size. Before, the name pushed the pin past the column's edge and under the controls beside it. The component's root now shrinks in a row host, so the host needs no extra class.
