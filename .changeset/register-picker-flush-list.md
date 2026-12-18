---
'@tallyui/components': patch
---

RegisterPicker draws as WCPOS v2's flush list: no card and no "Choose a register" title, a muted prompt "Which register is this device at?" above the rows, and an optional muted footnote "Change it later from your avatar · Switch register." under them, shown with the new `switchHint` prop. RegisterColumn forwards it as `pickerSwitchHint`.
