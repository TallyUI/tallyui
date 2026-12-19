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

## The test panel's timing chart and Recent attempts

Same demo at `/pos/barcode-scanning-settings?verdict=near` and `?verdict=scan`, which pass a fixture analysis, its
`keys` and a three-entry `history` (the chosen fixture first). Same browser, size and quality; light and dark.

- `tallyui-test-chart-near-light.jpg`, `tallyui-test-chart-near-dark.jpg`: threshold 24 ms; ⇧ 0–7 ↵ with 31 ms gaps,
  every bar after the first amber and over the dashed line; the near-miss verdict, the raise-threshold suggestion,
  the Shift notice; then Recent attempts (01234567 typing 31ms, 0123 too short 9ms, hello typing 180ms).
- `tallyui-test-chart-scan-light.jpg`, `tallyui-test-chart-scan-dark.jpg`: 0 1 2 3 ↵ with 9 ms gaps, blue bars
  well under the line; the scan verdict, the lower-minimum suggestion and the trailing-Enter note; Recent attempts
  with 0123 first.

The run also checked each bar column is `role="img"` with a spoken label (`Shift`, `Enter, 31 ms, over threshold`)
and is not a tab stop. No page errors in the run.

## The Sound section

Same demo at `/pos/barcode-scanning-settings`, which always passes `sound`: on, Classic, volume 0.15, success,
failure and vibration on (the demo passes `haptic` so the row shows; an app leaves it out on web, as v2 does). Its
`onTest` logs `Barcode sound preview <theme> <kind>`. Same browser, size and quality; light and dark.

- `tallyui-sound-on-light.jpg`, `tallyui-sound-on-dark.jpg`: after pressing the Soft radio: "Play a sound on scan"
  on; Sound theme with Classic, Checkout and Soft (Soft checked), each with its description and ▶ / ▶✕ previews;
  Volume at 0.15 with its ▶; Success sound, Failure sound and Failure vibration on.
- `tallyui-sound-off-light.jpg`, `tallyui-sound-off-dark.jpg`: after switching "Play a sound on scan" off (its
  `aria-checked` reads `false`): only that switch is left in the section.

The run also checked that pressing Soft's ▶✕ and then the Volume ▶ logged `soft failure`, then `soft success`. No
page errors in the run.

## The live test scan (R7e)

Same demo at `/pos/barcode-scanning-settings` with no `verdict` param: the Barcode Scanning Test group starts with v2's
dimmed accent "Keypress Event" capture box (placeholder "Scan a barcode here"), and a "Detected Barcode" box under it
keeps the code of the last trace detected as a scan. Every keydown in the capture box, Shift, Enter and Tab
included, is recorded with its time; the trace ends on Enter or Tab (focus stays in the field) or 500 ms after the
last key. The demo then runs `analyzeScanTrace` with the current values, draws its verdict and chart, puts it first in
Recent attempts (up to five) and clears the field. Same browser, size and quality; light and dark.

- `tallyui-test-live-light.jpg`, `tallyui-test-live-dark.jpg`: threshold 100 ms, after typing `01234567` and Enter in
  Playwright: the empty capture field, the timing chart (0–7 ↵), "Detected as a scan → 01234567", and Recent
  attempts with that scan first.

The `?verdict=scan|near|typing` routes still pass their fixtures, with no capture field. The run also checked a short
scan's Apply, slow typing, the idle end and the history order. No page errors in the run.

## v2

`docs/v2-parity/screens/v2/settings-barcode.jpg` is v2's Settings › Barcode Scanning; its first section, Scanning, is
the one ported first, with the same four rows, labels and defaults. Its Scanner section is ported as the optional
`inputSources` prop, without Android registration, the Electron device chooser, Bluetooth LE and toasts. Manual
Bluetooth UUID entry is done since (#1620, `settings/barcode-input-sources.tsx`, passed by the demo). Its Sound
section is ported as the optional `sound` prop; the app plays the sounds and
stores the values.
