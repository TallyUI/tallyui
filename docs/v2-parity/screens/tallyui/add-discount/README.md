# Add Discount: the Coupon tab (R8c)

TallyUI demo `/pos/add-discount` (apps/demo: an `Add Discount` button opens a `Dialog` holding
`DiscountForm layout="dialog"` with `onApplyCoupon` and two listed coupons, SUMMER10 and WELCOME5; a stub coupon check
accepts a listed code and refuses any other with `Coupon "<code>" does not exist!`), Playwright Chromium, 1280x800,
JPEG quality 70, light and dark (`colorScheme`; the dark shot comes from a page loaded in dark, not switched after
load).

- `tallyui-coupon-empty-light.jpg`, `tallyui-coupon-empty-dark.jpg`: the Coupon tab before any code is chosen, v2's
  state: the Coupon key in its 128 px column, the picker reading Select coupon... with its chevron, the "+" (New
  coupon) button beside it (the demo passes `onNewCoupon`), and Cancel and a disabled Apply in the footer at the
  bottom of the sheet under a rule.
- `tallyui-coupon-refused-light.jpg`, `tallyui-coupon-refused-dark.jpg`: the Coupon tab after typing `NOPE` into the
  picker's search box, pressing Escape (it closes the list and keeps the code) and pressing Apply: the inline refusal
  `Coupon "NOPE" does not exist!` above the Coupon row, the picker reading NOPE, Cancel and Apply in the footer and the
  dialog still open.

The run also checked that the page still reads "No discount applied" after the refusal (the sheet covers it in the
shots); that picking SUMMER10 from the list and pressing Apply closes the dialog and records `Coupon SUMMER10`; that
a listed code typed in lower case (`summer10`) applies as `Coupon SUMMER10`; and that the Quick discount tab with
Percent and `10` records `Quick discount 10%`. It also measured the Coupon key column at 128 px with the picker 8 px
after it (E5), the chevron at the trigger's right end (E6), the footer's bottom within 24 px of the sheet's on both
tabs with a 1 px top rule (E7), and the "+" button (E8). No page errors in the run.

## v2

`docs/v2-parity/screens/v2/coupon.jpg` is v2's Add Discount sheet on its Coupon tab, before any code is chosen; the
empty-state shots show the same state. The differences that still hold beside it:

- Both are full-height sheets docked at the left. v2's sits over the POS, beside its nav rail; the demo's sits over an
  otherwise empty page, at the window's edge.
- v2's sheet is white in light; TallyUI's is the theme's pale grey-blue background.
- v2 lines the segmented control and the Coupon row up with the title; TallyUI's body is inset 12 px further than the
  title (the form's own `px-3`).
- v2 leaves more room between the segmented control and the Coupon row than TallyUI's 8 px row gap.
- v2's footer rule runs the sheet's full width; TallyUI's stops at the sheet's padding on each side.
- v2's disabled Apply is a pale blue; TallyUI's is its primary at half opacity, a violet blue.
- v2 leaves 12 px between the Coupon key and the picker; TallyUI leaves 8 px (E5 pins the 128 px key column).
- v2's New coupon "+" is muted grey; TallyUI's is in the foreground colour.
- v2's close X sits level with the title; TallyUI's sits in the sheet's top-right corner. Dark: TallyUI's X is
  near-black on the near-black sheet and barely shows (#1882 / #2012).
- From v2's source, not a capture: v2's Quick discount tab sets Amount in the same 128 px key column
  (add-discount.tsx, `PropertyRow label={t('pos_cart.amount')}`); TallyUI's Quick tab has no key column.
