# Add Discount: the Coupon tab (R8c)

TallyUI demo `/pos/add-discount` (apps/demo: an `Add Discount` button opens a `Dialog` holding
`DiscountForm layout="dialog"` with `onApplyCoupon` and two listed coupons, SUMMER10 and WELCOME5; a stub coupon check
accepts a listed code and refuses any other with `Coupon "<code>" does not exist!`), Playwright Chromium, 1280x800,
JPEG quality 70, light and dark (`colorScheme`).

- `tallyui-coupon-refused-light.jpg`, `tallyui-coupon-refused-dark.jpg`: the Coupon tab after typing `NOPE` into the
  picker's search box, pressing Escape (it closes the list and keeps the code) and pressing Apply: the inline refusal
  `Coupon "NOPE" does not exist!` above the Coupon row, the picker reading NOPE, Cancel and Apply in the footer, the
  dialog still open and the page still reading "No discount applied".

The run also checked that picking SUMMER10 from the list and pressing Apply closes the dialog and records
`Coupon SUMMER10`, and that the Quick discount tab with Percent and `10` records `Quick discount 10%`. No page errors
in the run.

## v2

`docs/v2-parity/screens/v2/coupon.jpg` is v2's Add Discount sheet on its Coupon tab, before any code is chosen. The
differences visible beside it:

- v2's sheet is a full-height panel docked at the left over the POS; the demo's is a centred dialog sized to its
  content, over an otherwise empty page.
- v2's header has a close (✕) button; the demo's dialog header has only the title.
- v2's Quick discount / Coupon tabs are one full-width segmented control, the selected segment tinted blue with blue
  text; TallyUI's are two content-width outline toggles, and the selected one is only a faint grey in light. In dark
  the selected Coupon segment is a light grey with light text and barely reads.
- v2 sets the Coupon label in a wide left column and ends the picker with a chevron; TallyUI's label column is as
  wide as the word and the trigger has no chevron.
- v2 shows the "+" (New coupon) button beside the picker; the demo does not pass `onNewCoupon`, so it is absent.
- v2's shot is the empty state (Select coupon..., Apply disabled); this shot is the refusal state, so it has the red
  inline message and an enabled Apply, which v2's capture does not show.
- v2's footer sits at the bottom of the sheet under a rule; TallyUI's sits directly under the Coupon row.
