---
'@tallyui/components': minor
---

`PrinterForm` gains `testLoading` and `drawerLoading`, which disable Test Print or Open drawer and show a loader while the host works. As in WCPOS v2, Address and Port share one row, a warning appears when the vendor and printer language do not match, and the drawer connectors read "Pin 2 / Drawer 1" and "Pin 5 / Drawer 2". The catalogue key `printer_form.drawer_pin` is replaced by `printer_form.drawer_pin2` and `printer_form.drawer_pin5`.
