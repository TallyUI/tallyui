---
'@tallyui/components': patch
'@tallyui/pos': patch
---

A barcode scan during which a busy page mounts the tender pane again leaves the amount as it was before the scan, as long as `useBarcodeScanner` stays mounted. On an untouched balance the message about the scan also stays when the pane is mounted again. The tender pane's message about a scan now asks the cashier to check the number, under the new text key `pos_checkout.read_as_scan`. For an app with its own tender reducer or `init`: `TenderState` has a new optional field `preTypedLegs`, `tender-recorded` carries an optional `legsKey`, and there is a new action `run-end`. An `init` that drops `preTypedLegs` loses the message when the pane is mounted again.
