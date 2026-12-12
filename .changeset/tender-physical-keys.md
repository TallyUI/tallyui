---
'@tallyui/components': minor
---

On the web, a physical keyboard works the TenderPane keypad while focus is inside the pane: digits shift in, Backspace deletes the last digit, and Delete or Escape clears. There is no decimal key. The pane leaves keys alone in fields, with Ctrl, Cmd or Alt, while an outside dialog or popover is open, during a payment, on the pick list, and once nothing is due. Escape stays with a hosting dialog. Hosts that handle their own keys can pass `physicalKeys={false}`.
