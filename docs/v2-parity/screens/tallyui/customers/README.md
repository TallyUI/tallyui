# Customers screen: list, Add and Edit (R8d, R8e)

TallyUI demo `/pos/customers` (apps/demo: `CustomersList` over 25 made-up customers sorted by last name, searched on
name or email and shown 10 at a time, with an Add customer button; a row or Add opens `CustomerEditor` in a `Dialog`
over stub `create` and `update` calls that answer after 300 ms), Playwright Chromium, JPEG quality 70, light and dark
(`colorScheme`). `e2e/web/customers.spec.ts` runs at 1280x640 (the Edit shots at 1280x720), where the first ten rows
overflow the list, so rows 11 to 25 come by scrolling. `e2e/web/customers-fill.spec.ts` runs at 1280x1300, where they
fit, and takes `tallyui-customers-fill-1300-light.jpg`.

The dark shots come from a page loaded in dark (u7, `colorScheme: 'dark'`), not from switching the scheme on a page
already loaded. The ⚡ square at the bottom left of `tallyui-customer-add-dark.jpg` is the `expo start --web` dev
server's own floating button, not part of the app.

Retake: `pnpm exec playwright test e2e/web/customers.spec.ts e2e/web/customers-fill.spec.ts --project=chromium --workers=1`

- `tallyui-customers-light.jpg`, `tallyui-customers-dark.jpg`: the first page as v2's table at 1280x640, Abbott to
  Bishop, each with the whole billing address, in v2's bordered card with "Showing 10 of 25" under it.
- `tallyui-customer-add-light.jpg`, `tallyui-customer-add-dark.jpg`: the Add customer dialog with first name, last
  name and email filled, before Save.
- `tallyui-customer-edit-light.jpg`, `tallyui-customer-edit-dark.jpg`: Edit customer for Dan Bishop: his email, the
  GB VAT tax-id row, the billing summary and the top of the separate shipping address (its fields are below the fold
  of the dialog's scrolling body).

The run also checked that scrolling the list to its end shows 20 rows, then 25; that after paging to 20, part of an
email leaves one row and clearing it goes back to the first page of 10; that Save in Add puts the new customer at the
top; that Save in Edit renames the row, and stores a changed tax id while keeping both addresses; and that Cancel
leaves an edited row unchanged, so reopening it shows the old last name. No page errors in the run.

## Gaps

`CustomersList` loads the next page from `onEndReached`, which fires on scroll, and once by itself when the rows do not
fill the list (#1881). Rows 11 to 25 are reached by scrolling; in a window tall enough to show the first 10 rows, page 2
loads unasked and the third page waits for a scroll (`e2e/web/customers-fill.spec.ts`).

## v2

`docs/v2-parity/screens/v2/customers.jpg` is v2's Customers screen. The differences visible beside it:

- Both are a table with avatar, First name, Last name, Email, Billing address and Date created columns and a chevron
  (TallyUI's from 768 wide; narrower it keeps one row per customer, name and email stacked, "city, country" at the
  right). v2's Last name head is sorted, with an arrow; TallyUI's heads do not sort, as the app owns the order. v2 says
  "Mon 21 Aug"; TallyUI's default is the device's own short day ("Fri, Aug 21" in en-US), and the host can pass its own.
- Both tables sit in a bordered, rounded card 12 px under the search row. Both avatar columns are weight-1 columns like
  First name, the avatar at the cell's left, 12 px in: at 1280 First name starts about 160 px into v2's card and 169 px
  into TallyUI's, the same share of a card that is wider here, since v2 also has its sidebar.
- Both billing columns show the whole address on several lines, shaped by its country with
  `localized-address-format`, the country code last.
- Both draw "Showing 10 of N" at the right under the card. v2's caption ends with a sync button; TallyUI's has none
  (a separate issue: it needs a new icon in all three icon sets). Both captions sit clear of the screen's bottom edge
  with v2's 12 px gutter below them.
- v2's Add customer is an icon button in the header bar beside the settings and notification icons; TallyUI's is a
  filled text button before the search field.
- v2's search has a magnifier icon and stops at about half the width; TallyUI's has no icon and fills the row.
- Dark: the dialog's close X is near-black on the near-black panel and barely shows, and the Add customer button's
  dark indigo text on a light indigo fill is low in contrast (the dialog's Add Customer save button is the same).
  (tracked in #1882)
- TallyUI shows two header bars, "pos" and "Customers", above the list; v2 has one search row at the top and a left
  navigation sidebar.
- Dark: the avatar initials are dark indigo on a light indigo circle, the same pairing as the button, and low in
  contrast.

The repo has no v2 shot of the customer editor form: `customer-create.jpg` shows only the cart menu's "Add new
customer" entry. So the Add and Edit shots have no v2 counterpart to stand beside.
