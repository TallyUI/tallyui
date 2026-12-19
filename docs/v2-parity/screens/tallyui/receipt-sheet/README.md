# ReceiptSheet (queue row R4)

The demo screen `apps/demo/app/pos/receipt-sheet.tsx` in Chromium at 1280x800, reduced motion, JPEG quality 70.
v2 reference: `docs/v2-parity/screens/v2/receipt.jpg`.

- `sheet-light-1280x800.jpg`, `sheet-dark-1280x800.jpg`: `?open=1`, three templates; the Template picker, the
  Printer row, the `ReceiptPreview` child, and Close, Email Receipt, Print receipt on the right of the footer.
- `template-select-light-1280x800.jpg`, `template-select-dark-1280x800.jpg`: the same with the template Select open;
  "Kitchen ticket" is the disabled item (`aria-disabled="true"` in the browser).
- `one-template-light-1280x800.jpg`, `one-template-dark-1280x800.jpg`: `?open=1&one=1`; the Template row shows the one
  template's title as text.

Left out against v2 when these shots were taken, all done on main since (checked 19 Dec 2026; the shots predate them):
the close icon in the header (#950, on Dialog's `showClose` since #964), the printer switcher (#1033), Download PDF
(#1150, demo wiring in #2530) and the preview's zoom (#2530), all in `packages/components/src/sale/receipt-sheet.tsx`
and passed by the demo screen. The demo page's own header now follows the dark scheme too (#1157).
