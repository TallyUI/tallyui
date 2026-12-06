# Add Discount: the Coupon tab (R8c)

TallyUI demo `/pos/add-discount` (apps/demo: an `Add Discount` button opens a `Dialog` holding
`DiscountForm layout="dialog"` with `onApplyCoupon` and two listed coupons, SUMMER10 and WELCOME5; a stub coupon check
accepts a listed code and refuses any other with `Coupon "<code>" does not exist!`), Playwright Chromium, 1280x800,
JPEG quality 70, light and dark (`colorScheme`; the dark shot comes from a page loaded in dark, not switched after
load).

- `tallyui-coupon-refused-light.jpg`, `tallyui-coupon-refused-dark.jpg`: the Coupon tab after typing `NOPE` into the
  picker's search box, pressing Escape (it closes the list and keeps the code) and pressing Apply: the inline refusal
  `Coupon "NOPE" does not exist!` above the Coupon row, the picker reading NOPE, Cancel and Apply in the footer and the
  dialog still open.

The run also checked that the page still reads "No discount applied" after the refusal (the sheet covers it in the
shots); that picking SUMMER10 from the list and pressing Apply closes the dialog and records `Coupon SUMMER10`; that
a listed code typed in lower case (`summer10`) applies as `Coupon SUMMER10`; and that the Quick discount tab with
Percent and `10` records `Quick discount 10%`. No page errors in the run.

## v2

`docs/v2-parity/screens/v2/coupon.jpg` is v2's Add Discount sheet on its Coupon tab, before any code is chosen. The
differences visible beside it:

- Both are full-height sheets docked at the left. v2's sits over the POS; the demo's sits over an otherwise empty page.
- v2's Quick discount / Coupon tabs are one full-width segmented control, the selected segment tinted blue with blue
  text; TallyUI's are two content-width outline toggles, and the selected one is only a faint grey in light and dark.
- v2 sets the Coupon label in a wide left column and ends the picker with a chevron; TallyUI's label column is as
  wide as the word and the trigger has no chevron.
- v2 shows the "+" (New coupon) button beside the picker; the demo does not pass `onNewCoupon`, so it is absent.
- v2's shot is the empty state (Select coupon..., Apply disabled); this shot is the refusal state, so it has the red
  inline message and an enabled Apply, which v2's capture does not show.
- v2's footer sits at the bottom of the sheet under a rule; TallyUI's sits directly under the Coupon row.
- Dark: the sheet's close X at the top right is near-black on the near-black sheet and barely shows (tracked in
  #1882).
