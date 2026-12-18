# Refund from the order view (R8f)

TallyUI demo `/pos/order-detail` (apps/demo: the View tab's Refund button opens `RefundModal` over the order's two
lines; a stub `onConfirm` waits, closes the modal and shows `Refunded <amount> (demo: nothing was sent)` in the order's
footer; nothing is sent and no refund is kept), Playwright Chromium, 1280x720, JPEG quality 70, light and dark
(`colorScheme`). Retake the shots with:

```sh
pnpm exec playwright test e2e/web/order-detail-refund.spec.ts --project=chromium --workers=1
```

- `tallyui-refund-light.jpg`, `tallyui-refund-dark.jpg`: the modal after stepping Dash Digital Watch to 1 with its
  restock left ticked: the Price column reads $92.74 for the watch and $6.94 for the bottle, the watch line's
  Refund Amount reads $92.74, Refund Total $92.74, "Enter a reason." under the total and Process
  Refund disabled.

The run also checked that entering a reason and confirming closes the modal and shows the note with the same amount,
and that the close X, or Cancel with a line chosen, closes the modal with no note. No page errors in the run.

## v2

`docs/v2-parity/screens/v2/refund.jpg` is v2's Refund Order #35895 sheet before anything is chosen. The differences
visible beside it:

- v2's is a full-height sheet docked at the right over the orders list; TallyUI's is a centred modal over the order
  view.
- v2 opens with a "Total $103.22" row under the title. TallyUI's form has a Total row too, but it is not in view in
  this shot: the list starts at the Product header.
- v2's columns are PRODUCT, PRICE, QTY, REFUND QTY, REFUND AMOUNT, upper case and muted over a ruled header. TallyUI's
  are Product, Price, Qty, Refund Qty, Refund Amount, Restock in normal case, with a Restock checkbox per line. Price
  is each line's unit price with tax ($92.74, $6.94); v2's shot reads 92.00 for its watch.
- v2's refund quantity is a number box; TallyUI's is a − / + stepper.
- v2's line and Custom Amount cells show amounts without a currency sign (92.00, 0.00); its Total and Refund
  Total rows show the sign ($103.22, $0.00). TallyUI shows the sign everywhere ($92.74, $0.00).
- v2 has one Custom Amount field. TallyUI has Shipping ("Up to $5.00") and a signed Adjustment field.
- v2's reason is optional ("Reason for refund (optional)"); TallyUI's is required, so "Enter a reason." shows and
  Process Refund stays disabled until one is typed.
- v2 pins Cancel and Process Refund at the bottom right of the sheet under a rule; TallyUI's sit at the bottom left of
  the form.
- v2's shot is the empty state ($0.00); this shot has the watch chosen.
- Dark (taken on a page loaded dark): Cancel, Close and Receipt are dark outline buttons with light text and read
  well; the close X at the top right is a light glyph on the dark card and reads well (since #2012, which closed
  #1882); the disabled Process Refund is a dim indigo fill with dark indigo text.
