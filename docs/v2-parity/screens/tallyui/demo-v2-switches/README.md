# Demo v2 switches: Order details Tax exempt and Custom fields, the movement keypad, the stilled tender cart (R8a, R8g)

Shared components already draw these v2 rows; these demo pages now turn them on. Playwright Chromium, 1280x800,
JPEG quality 70, light and dark (`colorScheme`), taken with a scratch script (not an always-on e2e spec), except
the `tallyui-note-sheet-json-*` pair, which `e2e/web/demo-v2-switches.spec.ts` S5 writes at 1280x720 on every run.

- `tallyui-note-sheet-light.jpg`, `tallyui-note-sheet-dark.jpg`: `/pos/sale-note` (the Cart's `noteSheet` with
  `customFields`, and `useSale` capabilities `taxExempt: true`). After Add Shirt, ⋮ › Order details: the Customer
  note, Tax exempt switched on (its `aria-checked` reads `true`) with "Removes all tax from this order, including
  fees and shipping.", and Custom fields with one field added (`Table` = `12`, its Remove) above the custom-field add
  button and Close (these two pictures predate #2587, where the button became v2's outline "+ Custom field",
  accessible name "Custom field", and the sheet gained a header ✕). Behind the sheet the cart's tax row reads €0.00 and Checkout €12.50.
- `tallyui-note-sheet-json-light.jpg`, `tallyui-note-sheet-json-dark.jpg`: `/pos/sale-note` with `noteSheet.json`, at 1280x720, taken by `e2e/web/demo-v2-switches.spec.ts` S5 after Add Shirt, ⋮ › Order details, JSON (the order with its Shirt line), then Form again: the Form and JSON tabs under the title, the note, Tax exempt and Custom fields in the Form tab, and Close below the tabs.
- `tallyui-paid-in-keypad-light.jpg`, `tallyui-paid-in-keypad-dark.jpg`: `/pos/register/movement` (MovementSheet
  `keypad`). Paid in after pressing the keypad's 1, 2, ., 5, 0: the amount field reads `12.50` in the large keypad
  face, the 1-9 / . 0 ⌫ keypad under it, then the reason chips and field, and "Put €12.50 in" (disabled until a
  reason is given). `/pos/register/panel` passes the same keypad through RegisterPanel's `movementKeypad`.
- `tallyui-tender-stilled-light.jpg`, `tallyui-tender-stilled-dark.jpg`: `/pos/sale-charges` in tender at 1280 wide
  (the wide Cart's `tenderLedger={{ readOnlyLines: true }}`). After Add Shirt and Checkout: the cart beside the tender
  pane shows the checkout title and the Shirt line read-only, with no line editing, Discount, Order discount or Add
  charge (the run checked none of those buttons is in the cart), then the totals, the Payments ledger and Order
  details.

The json and note shots above were taken before `/pos/sale-note` passed `noteSheet.onPrint`, so they show Close
alone; S6 (no screenshot) checks that the page now draws Print beside Close and that Print closes the sheet.

No page errors in the run.

## v2

- `docs/v2-parity/screens/v2/note.jpg` is v2's Order details. Both have the Customer note, the Tax exempt switch with
  the same line, and custom fields (and, with `noteSheet.json`, the Form / JSON tabs, drawn by both as underlined
  text, the tab row running the full width of the fields), each label on the left of its field (stacked above it on a
  phone). Differences: v2 has the
  Hand over section (Status, Cashier, Store, Register, Send), a "+ Currency" button, and a Void / Close / Print /
  Sync order foot; TallyUI lists the added fields inline with v2's "+ Custom field" outline button (#2587, after
  these shots), then Close, and Print beside it when the host passes `onPrint` (desk Q5: Close + Print only; v2's
  Void and Sync order are not drawn). On a phone both stack the foot full width, Print above Close.
- Both end the custom fields with a "Hidden fields · N fields" row for the private (`_`) meta, with Show / Hide.
  Difference: v2's opened rows are editable with Remove; TallyUI's are read-only text (key and value), since TallyUI
  refuses every write to a `_` key. The shots above were taken before the row existed.
- `docs/v2-parity/screens/v2/register.jpg` is v2's register panel with its Paid in / Paid out / No sale buttons; it
  does not show the Paid in sheet itself, so the keypad shot has no v2 capture of the same state to sit beside.
- `docs/v2-parity/screens/v2/tender.jpg` is v2's checkout. Both still the cart's lines (no quantity box, no line
  actions) and put the Payments ledger (No payments yet, Total, Paid, Remaining) under the totals. Differences: v2's
  totals follow straight after the lines, where TallyUI's sit at the foot of the cart column with space above; TallyUI
  adds an "Order details" link under the ledger; v2 has no app header over the tender pane.
