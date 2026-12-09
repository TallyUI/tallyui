---
'@tallyui/primitives': patch
---

On web, Space now presses a focused Checkbox, Switch, RadioGroup item, Tabs trigger, Select item and Combobox item, and the Item, CheckboxItem and RadioItem of DropdownMenu and ContextMenu (#2073). react-native-web treats Space as a press only for a button. Before this change, Space did nothing on these controls and scrolled the page instead. Enter is unchanged.
