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
Percent and `10` records `Quick discount 10%`. It also measured the Coupon key column at 128 px with the picker 12 px
after it (E5), the chevron at the trigger's right end (E6), the footer's bottom within 24 px of the sheet's on both
tabs with a 1 px top rule (E7), the "+" button (E8), a white sheet in light (E9), the segmented control level with
the title's left edge and 24 px above the Coupon row (E10), both footer rules as wide as the sheet (E11), the close X
level with the title (E12), the disabled Apply in the theme's pale blue at full opacity and in the primary once a
coupon is picked (E13), the "+" in the muted foreground (E14), and the Quick tab's Amount key at 128 px with the field
12 px after it (E15). No page errors in the run.

## v2

`docs/v2-parity/screens/v2/coupon.jpg` is v2's Add Discount sheet on its Coupon tab, before any code is chosen; the
empty-state shots show the same state. The differences that still hold beside it:

- Both are full-height sheets docked at the left. v2's sits over the POS, beside its nav rail; the demo's sits over an
  otherwise empty page, at the window's edge.
- v2's disabled Apply is a pale blue with a white label; TallyUI's is the theme's selected pale blue (`bg-selected`,
  the Coupon segment's fill) with the selected ink as its label, since a white label on that fill would not read.
- v2's sheet padding is 16 px; TallyUI's sheets keep their 24 px (`p-6`), so the body, the X and the footer sit 8 px
  further in from the sheet's edges than v2's.
