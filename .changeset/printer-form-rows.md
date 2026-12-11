---
'@tallyui/components': patch
---

`PrinterForm` lays each field out as a row: the label in a 128 px column with the control beside it, as WCPOS v2's Edit Printer dialog does. Its choice groups wrap when the dialog is narrow. Behaviour, labels and testIDs are unchanged; each row has a new `printer-form-row-<field>` testID.
