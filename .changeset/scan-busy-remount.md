---
'@tallyui/components': patch
'@tallyui/pos': patch
---

A barcode scan during which a busy page mounts the tender pane again in most cases leaves the amount as it was before the scan, as long as `useBarcodeScanner` stays mounted; the tender pane page in the docs names when digits can stay in it. On an untouched balance the message about the scan also stays when the pane is mounted again. The tender pane's message about a scan now asks the cashier to check the number, under the new text key `pos_checkout.read_as_scan`. For an app with its own tender reducer or `init`: `TenderState` has a new optional field `preTypedLegs`, `tender-recorded` carries an optional `legsKey`, there is a new action `run-end` with an optional time `at` and `open`, and `run-start` takes an optional `at` and `midScan`. A reducer that forgets the earlier amount on every `run-start` loses it when the pane is mounted again during a scan. A `run-end` without a time means that a pane saw no key for 150 ms: keep the time of the last key, drop `open`, and with no such time change nothing. An `init` that drops `preTypedLegs` loses the message when the pane is mounted again.
