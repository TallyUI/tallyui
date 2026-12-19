# Products screen: v2's read columns (R9a), toolbar (R7b)

TallyUI demo `/pos/products-screen` (apps/demo: `ProductTable` with `columns={useProductsScreenColumns()}` under a
`ConnectorProvider` with `medusaConnector`, five Medusa products in EUR), Playwright Chromium, 1280x800, JPEG quality
70, light and dark (`colorScheme`). `e2e/web/products-screen.spec.ts` writes both shots only with `TALLYUI_SHOTS=1`.

- Toolbar: a "Search Products" field (`SearchInput`, name, SKU or barcode) and under it `ProductFilterBar` with the
  In Stock, On Sale and Category pills. In Stock hides out-of-stock and backorder products; On Sale keeps a product
  whose price or a variant's price has a was price; Category picks one of the fixtures' categories.
- Footer: "Showing N of M" at the bottom right, the products shown out of the five.
- `tallyui-light.jpg`, `tallyui-dark.jpg`: the default state. In Stock is on, so the out-of-stock Cashmere Scarf is
  hidden and the footer reads "Showing 4 of 5". Columns left to right: image (no head), Product, Stock, Stock Status,
  Categories, Price. Wool Beanie is tracked with 52 (Manage on), Gift Card is not tracked (— and Manage off), Enamel
  Mug is on sale (€9.00 was €12.00), Organic Tee has five variants ("5 variations"). The Manage switches are
  disabled: the columns are read-only.

No page errors in the run.

## v2

`docs/v2-parity/screens/v2/products.jpg` is v2's Products screen and the reference for these columns. v2's quantity
is an editable field and its switch toggles; here both are read-only. v2's Regular Price and Sale Price columns are
left out: the one Price column shows a sale price with the price it replaces.

v2's Featured and Brands pills are left out: Medusa has no featured flag or brands. The Tag pill is drawn since
#2817 (the fixtures now carry tags), after these shots. v2's footer also holds a tax-display switch ("Shop base")
and a sync button; the demo has the sync button since #2800, and still no tax-display switch.

The editable quantity, the Manage switch and the Regular Price and Sale Price columns exist behind
`useProductsScreenColumns`'s `edit` option (#1511), drawn by the demo's `products-edit` screen; this read-only
screen does not pass it, so its shots stay as described above.
