---
'@tallyui/components': patch
'@tallyui/pos': patch
---

A barcode scan during which a busy page mounts the tender pane again leaves the amount as it was before the scan. The tender pane's message about a scan now asks the cashier to check the number, under the new text key `pos_checkout.read_as_scan`.
