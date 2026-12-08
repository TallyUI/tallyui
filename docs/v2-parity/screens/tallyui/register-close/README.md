# Register close: RegisterCount keypad-first (R3a), Other tenders (R3b) and the result band

TallyUI demo `/pos/register/count` (apps/demo: a counting session expecting €200.00 cash, `onPrint` wired to a
demo line), Playwright Chromium, 1280x800, JPEG quality 70, light and dark (`colorScheme`).

- `tallyui-first-load-light.jpg`, `tallyui-first-load-dark.jpg`: first load: the amount with its keypad open, "Count by
  notes and coins" closed, Close reading "Close & print" (disabled until an amount is entered); no result box yet.
- `tallyui-keys-200-collapsed-light.jpg`, `tallyui-keys-200-collapsed-dark.jpg`: after `2`, `0`, `0` on the keypad and
  a press outside the entry: the keypad has folded away, "Tap the amount to edit it" shows, and the result box reads
  Expected €200.00 over a muted Exact €0.00 band.
- `tallyui-notes-and-coins-open-light.jpg`, `tallyui-notes-and-coins-open-dark.jpg`: "Count by notes and coins" open,
  two €50 tiles tapped: the amount reads 100.00, the tile tap has folded the keypad, and the band reads Short €100.00.
- `tallyui-other-tenders-open-light.jpg`, `tallyui-other-tenders-open-dark.jpg`: after `5` on the keypad, "Other
  tenders" pressed open (the demo seeds one €22.00 card sale): the keypad has folded, the band reads Short €195.00
  (cash only), and an empty "Card counted (€)" field shows under the open fold.

No page errors in the run.

## v2

`docs/v2-parity/screens/v2/register-close.jpg` is v2's register close. TallyUI ports its keypad-first amount, the
"Count by notes and coins" fold, the "Close & print" label, its count note, and its Expected / Short / Over result box:
an Expected row over a band tinted by the result (bad for Short, ok for Over, muted for Exact) with the word and the
unsigned amount. The band leaves out v2's arrow / check icon: TallyUI has no arrow glyphs.
