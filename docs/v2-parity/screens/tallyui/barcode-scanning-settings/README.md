# Settings › Barcode scanning: the Scanning section (R6)

TallyUI demo `/pos/barcode-scanning-settings` (apps/demo: `BarcodeScanningSettings` with its values in local state,
starting at v2's defaults 24 / 8 / '' / '', and a muted line under the section printing the saved values),
Playwright Chromium, 1280x800, JPEG quality 70, light and dark (`colorScheme`).

- `tallyui-defaults-light.jpg`, `tallyui-defaults-dark.jpg`: the "Scanning" group at v2's defaults: Barcode Average
  Time Input Threshold (ms) 24, Barcode Minimum Length 8, empty prefix and suffix; the saved line reads
  `threshold 24 ms · minimum length 8 · prefix "" · suffix ""`.
- `tallyui-min-length-12-light.jpg`, `tallyui-min-length-12-dark.jpg`: after typing `1a2` into Barcode Minimum Length
  (the field focused): the `a` is dropped, the field shows `12` and the saved line reads `minimum length 12`.

No page errors in the run.

## The Scanner section (input sources)

Same demo at `/pos/barcode-scanning-settings?sources=1`, which passes fixture `inputSources`: an HID POS profile
named "Front counter" whose key is the live HID control's, a Bluetooth serial profile with no live key, and both
controls available. Same browser, size and quality; light and dark.

- `tallyui-scanner-list-light.jpg`, `tallyui-scanner-list-dark.jpg`: the Scanner group under Scanning: "Front
  counter" (HID POS · 1504:4608) reads Connected, "Handheld scanner" (Bluetooth serial · its service UUID) reads
  Not in range, each with its ⋮ menu; then the registered hint and the Direct connection row with "Connect another
  scanner (advanced)".
- `tallyui-scanner-sheet-light.jpg`, `tallyui-scanner-sheet-dark.jpg`: that button opens the right-side sheet; after
  pressing "Connect over Bluetooth serial" both buttons read Disconnect, and once the sheet closes the Bluetooth row
  reads Connected.

No page errors in the run.

## v2

`docs/v2-parity/screens/v2/settings-barcode.jpg` is v2's Settings › Barcode Scanning; its first section, Scanning, is
the one ported first, with the same four rows, labels and defaults. Its Scanner section is ported as the optional
`inputSources` prop, without Android registration, manual Bluetooth UUID entry, the Electron device chooser,
Bluetooth LE and toasts. v2's Sound section is not part of this component.
