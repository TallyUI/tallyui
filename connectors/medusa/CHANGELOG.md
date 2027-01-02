# @tallyui/connector-medusa

## 6.65.0

### Minor Changes

- 95f99e6: One order that cannot be read no longer stops a whole refunds read. `getOrders` takes an optional `onUnreadable(id)`: an order the store sent but the connector cannot read is left out and its ID is given to the callback. Without it the call rejects, as before. `useStoreRefundsInRange` uses it: in a report with a scope the refund of such an order is in `unscoped`, and its order is named in the new `unreadableOrders`. Show both, because such a refund is not in the report's refund figure.

### Patch Changes

- Updated dependencies [09965e5]
- Updated dependencies [95f99e6]
  - @tallyui/core@6.65.0

## 6.64.0

### Patch Changes

- Updated dependencies [e0262ce]
  - @tallyui/core@6.64.0

## 6.63.0

### Minor Changes

- eaccdf2: The till checks the device's clock when a register is opened, because a wrong clock puts the wrong time on every sale and report.

  - A clock set before 2020, or more than 24 hours ahead of a Medusa or Vendure store, is refused: the cashier sets the date and time first. Those stores would refuse the opening and every sale.
  - A clock 10 minutes or more away from the store's time is asked about, and so is one more than a day behind the last use of the register when the store can't be reached. The cashier can open the register anyway. Who did that, and which times were shown, is kept with the session. A record of the register that is dated in the future is asked about once, not at every opening.
  - **For apps:** pass `readStoreClock` to `useRegisterSession`, from the connector's new `storeClock`. `OpenRegisterCard` shows the refusal and the question. An opening screen of your own must handle `RegisterClockRefusedError` and `RegisterClockQuestionError`, and answer the question with `acceptClock`.
  - The Medusa and Vendure plugins must send `storeTime` in `GET /tally/v1/info`. With an older plugin the till only compares with the register's last use.
  - The register sessions schema is now version 4. This is one-way: an app rolled back to an earlier version can't read the register sessions.

- 17f5162: A Medusa or Vendure store can now say in `/tally/v1/info` that it understands a payment taken while no register session was open (`paymentWithoutSession: 1`). At such a store the till leaves that payment out of the session's expected cash and tells the store so, at any order version. No store plugin declares it yet, so no figure changes. A server on `@tallyui/core` that does not declare it refuses such a sale, and the cashier is told why and what to do. Known limit (#3559): when a store declares it and later stops, a sale completed before that is refused until the store declares it again; a server that ignores the field takes the sale and expects more cash than the till. The contract is `docs/contract/payment-without-session.md`.

### Patch Changes

- a4ece9e: The store's time for the clock check at register opening is asked uncached. An answer kept by a browser, a page cache or a CDN carries an old time, and the till would then ask about a clock that is right. The WooCommerce connector also adds a changing `_` value to the address, because a page cache in front of a WordPress site can keep the answer whatever the browser asks for.
- Updated dependencies [eaccdf2]
- Updated dependencies [17f5162]
- Updated dependencies [fff3b14]
- Updated dependencies [c641214]
- Updated dependencies [d8ad043]
  - @tallyui/core@6.63.0

## 6.62.0

### Patch Changes

- Updated dependencies [c5b0298]
- Updated dependencies [1e11988]
- Updated dependencies [bfc957c]
  - @tallyui/core@6.62.0

## 6.61.0

### Patch Changes

- Updated dependencies [a4fc6c2]
- Updated dependencies [d49864e]
- Updated dependencies [b78efb5]
  - @tallyui/core@6.61.0

## 6.60.0

### Patch Changes

- Updated dependencies [48ab20a]
- Updated dependencies [7f2de85]
- Updated dependencies [359477d]
- Updated dependencies [8fd276d]
- Updated dependencies [a7fdd40]
- Updated dependencies [20844ad]
  - @tallyui/core@6.60.0

## 6.59.0

### Patch Changes

- Updated dependencies [1ab613f]
- Updated dependencies [9f3ed2f]
- Updated dependencies [d2c2822]
- Updated dependencies [3dd578a]
- Updated dependencies [6edbc7c]
- Updated dependencies [ad3b1d4]
  - @tallyui/core@6.59.0

## 6.58.0

### Minor Changes

- cc5ae99: The till can now learn what became of a card payment the store had not confirmed (#1810). It asks a store that advertises `payment.outcomes`, when `useOrderOutbox` is given `paymentOutcomes`; call `askPaymentOutcomes()` when the till comes back online. A payment that is decided after its session closed is listed on the register's next Z, under "Card payments decided after their session closed", with its own totals. The closed Z does not change, and the new Z's own sales, takings and tax do not include it. The orders list and the closure sheet show the latest answer, and a card payment to check that came from an earlier session now names that session.

  Register contract 8 sends the store which sales and card payments a closure left out (`leftOut`) and which earlier ones were decided since (`latePayments`). Orders move to schema version 35. That step is one-way: an older version of the app does not see orders stored by this one.

  A Z template of your own has to print `late_card_payments` to show the list on paper.

### Patch Changes

- Updated dependencies [cc5ae99]
- Updated dependencies [68ef256]
- Updated dependencies [27b0e88]
  - @tallyui/core@6.58.0

## 6.57.0

### Patch Changes

- Updated dependencies [2574a6b]
- Updated dependencies [eec024a]
  - @tallyui/core@6.57.0

## 6.56.0

### Patch Changes

- @tallyui/core@6.56.0

## 6.55.0

### Minor Changes

- 6929666: `productEdit` on `createMedusaAdminUserConnector` now edits a product's name, status and categories, and a variant's SKU, beside the base price and barcode it already edited.

  A target with only a `productId` now reads and writes the product itself. Before, it answered `null`. A target with a `variantId` edits that variant's base price, SKU and barcode, and never the name, status or categories.

  Medusa's own text is shown when it refuses a duplicate SKU. Choosing a category that was deleted while the edit was open is refused with "One of these categories is no longer in the store." When a category the product was in is deleted, the edit is a conflict. When a chosen category is deleted in the moment between the last check and the write, the store should save the other categories without it, and the edit is reported as not confirmed.

  Categories are read-only, with the reason in the snapshot's `readOnly`, in a store with more than 2,000 of them and for a store account that may not read them. The name and status can still be edited then.

### Patch Changes

- The product edit of names, status, categories and SKUs was read from Medusa 2.21.0's code and tested on fakes, no live store run. Try it on a test store before you turn it on.

  With Medusa's `rbac` and `rbac_filter_fields` flags both on (both are off by default), or in a store with more than 2,000 categories, a product that comes back without its categories counts as having none. The categories are read-only then.

- e5b106c: `productEdit`: a product's name and status can be edited when Medusa leaves the categories out of the product because the store account may not read them. Before, the whole product was refused as an unexpected answer. The categories stay read-only, as they already were for such an account.
  - @tallyui/core@6.55.0

## 6.54.0

### Patch Changes

- 2d87d30: On a Medusa order, a tax row that adds up lines with different tax names now shows its tax code, or its rate when it has no code. Before, it showed the name of the first line for the whole amount.
  - @tallyui/core@6.54.0

## 6.53.0

### Minor Changes

- 3755539: Filter Medusa order history to orders with no customer by passing `customerId: 'guest'` to `listOrders`. This requires MedusaPOS plugin contract 34 or later.
- c27116b: Call `refreshStock(productIds)` on the stock runner to check selected products without reading the whole catalogue. Medusa implements the new optional `fetchForProducts` adapter method. If reads overlap, each row keeps the result of the read that started later.

### Patch Changes

- Updated dependencies [42fa05f]
- Updated dependencies [3755539]
- Updated dependencies [bf60e1a]
- Updated dependencies [ba71f65]
- Updated dependencies [047b72b]
- Updated dependencies [2d0f44e]
- Updated dependencies [c27116b]
  - @tallyui/core@6.53.0

## 6.52.0

### Patch Changes

- Updated dependencies [e6c1941]
  - @tallyui/core@6.52.0

## 6.51.0

### Minor Changes

- 774aa84: Barcode is a product edit field. `ProductEditSnapshot` gains an optional `barcode: { value: string | null }` (the platform's own barcode field, never a fallback to EAN or UPC) and `ProductEditChange` gains `{ field: 'barcode', from, to }`; core refuses an empty or untrimmed value, and `null` clears the barcode.

  Medusa reads and writes a variant's raw `barcode` (`POST /admin/products/:id/variants/:variant_id`). A 400, such as the store's duplicate barcode refusal, comes back as refused with the store's message; a 403 is forbidden. The snapshot offers the barcode whenever the variant response carries the field, even when no price binds.

  The Products screen columns take an opt-in `barcode` option that adds a Barcode column after the name. A single-variant row edits its barcode inline: it saves on blur or Enter, trims the value, saves an emptied box as no barcode, and on a refusal puts the old barcode back and shows the store's message. A row with more than one variant, or a host that passes `readOnly`, shows the barcode as plain text.

  `useProductEdit` reads a barcode change's current value like a SKU's, and Vendure never offers a barcode edit.

### Patch Changes

- 0ac2d0a: A refused product edit now says why. `ProductEditResult`'s `refused` result takes an optional `reason`, and `ProductEditNotice` carries the result's `message` and `reason`. The products screen shows "The sale price must be lower than the regular price. Nothing was saved." when the reason is `sale_not_below_regular`, which the WooCommerce connector now sends, and shows the connector's own message for any other `invalid` refusal. A refusal with no message reads as before. Medusa and Vendure no longer pass on the server's HTTP 400 text, so those refusals show the generic sentence, Vendure limits its plugin's refusal message to 200 characters, and the screen treats a blank message as missing.
- Updated dependencies [774aa84]
- Updated dependencies [ee552ea]
- Updated dependencies [6046c15]
- Updated dependencies [0ac2d0a]
- Updated dependencies [303ea6d]
- Updated dependencies [6048469]
- Updated dependencies [f2402bc]
- Updated dependencies [5e5a78f]
  - @tallyui/core@6.51.0

## 6.50.0

### Patch Changes

- @tallyui/core@6.50.0

## 6.49.1

### Patch Changes

- @tallyui/core@6.49.1

## 6.49.0

### Patch Changes

- 5f0c7ac: The Medusa connector's `listOrders` finds an order by a scanned EAN-13 or an all-digit SKU: from MedusaPOS plugin contract 26, an all-digit search of 7 or more digits asks both the plugin's `GET /tally/v1/orders` (line items by SKU) and `GET /admin/orders?q=…` (phone, email), and returns their newest-first union with each order once and no `total`. 1-6 digit searches (display numbers), register filters and stores below contract 26 are unchanged.
- Updated dependencies [60a91f7]
  - @tallyui/core@6.49.0

## 6.48.0

### Patch Changes

- 9ee2c22: The Medusa connector's `listOrders` sends every search that is not all digits through the MedusaPOS plugin's `GET /tally/v1/orders` from plugin contract 26, where it also matches an order's line items by name or SKU, so an Orders search for a product finds the order without a register filter. Below contract 26, and without the plugin, searches stay on `GET /admin/orders?q=…`; 7+ digit searches (phone numbers) stay there at every contract (#2745).
  - @tallyui/core@6.48.0

## 6.47.0

### Patch Changes

- Updated dependencies [8129bd0]
  - @tallyui/core@6.47.0

## 6.46.0

### Patch Changes

- Updated dependencies [7ab7451]
  - @tallyui/core@6.46.0

## 6.45.1

### Patch Changes

- Updated dependencies [ece5864]
  - @tallyui/core@6.45.1

## 6.45.0

### Patch Changes

- Updated dependencies [232bf1f]
- Updated dependencies [b8f34ce]
  - @tallyui/core@6.45.0

## 6.44.0

### Patch Changes

- Updated dependencies [16798e5]
  - @tallyui/core@6.44.0

## 6.43.0

### Patch Changes

- @tallyui/core@6.43.0

## 6.42.0

### Patch Changes

- @tallyui/core@6.42.0

## 6.41.0

### Patch Changes

- @tallyui/core@6.41.0

## 6.40.0

### Patch Changes

- Updated dependencies [ca033f4]
  - @tallyui/core@6.40.0

## 6.39.0

### Minor Changes

- 8b4b259: A paired Medusa customer display reads the store's display advertisement (`GET /tally/v1/display/info`, plugin contract 14), so it uses the store's ICE servers.

### Patch Changes

- @tallyui/core@6.39.0

## 6.38.0

### Patch Changes

- @tallyui/core@6.38.0

## 6.37.0

### Patch Changes

- @tallyui/core@6.37.0

## 6.36.0

### Patch Changes

- Updated dependencies [3570445]
  - @tallyui/core@6.36.0

## 6.35.0

### Patch Changes

- Updated dependencies [b00411d]
  - @tallyui/core@6.35.0

## 6.34.1

### Patch Changes

- @tallyui/core@6.34.1

## 6.34.0

### Patch Changes

- Updated dependencies [0e8da41]
- Updated dependencies [3f0afec]
  - @tallyui/core@6.34.0

## 6.33.0

### Minor Changes

- 683bd67: Include per-rate tax rows on Medusa order items and shipping charges so refunds retain their tax breakdown by rate.

### Patch Changes

- Updated dependencies [f0f423b]
- Updated dependencies [8e95777]
- Updated dependencies [e4267f8]
  - @tallyui/core@6.33.0

## 6.32.0

### Patch Changes

- 90b635b: Store orders read from Medusa carry the customer's tax IDs the sale was made with (`customer.taxIds`, from the order's `metadata.tally_customer_tax_ids`); a malformed entry is ignored.
  - @tallyui/core@6.32.0

## 6.31.0

### Minor Changes

- 3453764: Medusa: with a `stockLocationId`, the till now taxes at the stock location's country and province, as Medusa taxes the POS order, instead of at the chosen country. The chosen region and country still set the currency and prices. `pricingContext.tax_country` names the country that taxed (#2371).

  **A till can now stop at store settings.** A till whose stock location has no address country now stops at settings with "the till's stock location has no address with a country; set it in Medusa". A till whose location is in a country that no region with the till's currency covers stops with "the till's stock location is in XX, which no EUR region covers; Medusa refuses POS orders there" (with its own country and currency). The MedusaPOS plugin creates no order at such a location, so these tills could not complete a sale before either. Fix the location's address or regions in Medusa Admin, then retry.

### Patch Changes

- cc2fd78: When two Medusa tax rates in the same tax region match a product at the same priority (two product rules on one product, two product-type rules on one type, or two country rates competing to be added to a combinable province rate), the till now picks the rate with the lowest id, as Medusa's tax module does (#2371). Before, it picked whichever rate the admin API listed first, which could tax the sale at a different rate from the Medusa order. Stores with no such ties see no change.
- Updated dependencies [51480ee]
- Updated dependencies [784d2b4]
  - @tallyui/core@6.31.0

## 6.30.0

### Patch Changes

- 439cbca: Fixes a Medusa tax bug in 6.29.0 (#2380): when two store-settings reads overlapped, a read the till dropped could still rebuild the connector's tax-override index, so a product with a tax override could be taxed at the wrong rate. Reads overlap whenever `useStoreSettings`' context changes mid-read. That happens on a cold start from cached settings, when capabilities arrive after mount, and on a region change, retry or reconnect.

  - `TallyConnector` gains an optional `adoptStoreSettings(settings)`. `useStoreSettings` calls it with each result it accepts, before `ready`, and never with one it drops.
  - Once a Medusa connector has been given settings by `adoptStoreSettings` or `hydrateMedusaTaxOverrides`, only those two calls rebuild its index; its own `storeSettings` reads no longer do. A host that restores cached settings with `hydrateMedusaTaxOverrides` and sells while `useStoreSettings` loads therefore keeps the cached rates until the new settings are accepted.
  - A host that calls `storeSettings` directly and never adopts or hydrates keeps the 6.29.0 behaviour: the latest read builds the index.

- Updated dependencies [8589646]
- Updated dependencies [439cbca]
  - @tallyui/core@6.30.0

## 6.29.0

> **Known issue, fixed in 6.30.0:** when two store-settings reads overlapped, a read the till dropped could still rebuild the Medusa tax-override index, so a product with a tax override could be taxed at the wrong rate (#2380). Upgrade to 6.30.0 rather than use this version.

### Minor Changes

- bd010fe: `createMedusaConnector` and `createMedusaAdminUserConnector` take an optional `stockLocationId`, the till's Medusa stock location. With it, a variant's stock counts only that location's levels, so a shop till no longer shows warehouse stock as sellable. Without it (or with an empty string), stock still sums every location. Product replication and the stock reconcile now read each level's `location_id`; products stored before the upgrade pick it up from the stock reconcile's next pass or their next replication, so a host without the stock reconcile should resync products.
- 8689780: Medusa store orders now list their promotion codes. `toMedusaStoreOrder` fills `coupons` from the item and shipping-method promotion adjustments (`ORDER_FIELDS` now selects `*items.adjustments` and `*shipping_methods.adjustments`), with one entry per code. Each line's discount and discount tax are shared between its codes in proportion to their amounts. An adjustment that is not tax-inclusive carries a net amount, so it is first scaled to gross by the line's own discount. The codes sum exactly to the order's `discountMinor` and `discountTaxMinor`, so a reprint lists each code with its own amount. An adjustment without a code still takes its share of the rounding but is not listed.

  Reopening an order with a coupon is still refused. The refusal now tells the cashier why: the till cannot apply a coupon again when it reopens an order, so the change has to be made in the store.

- f364ccb: New `medusaTaxClassLabels(settings)`, a display-only list of the store's override tax classes, each `{ id: 'override:<rateId>', label }` with the rate's name (or its percent when the name is blank).

  - **Use it for** `ProductEditSheet`'s `taxClasses`. The Tax row then names a Medusa override rate instead of showing the raw `override:` key.
  - **Never pass it to** `Cart` or `ChargeForm` `taxClasses`. Their tax chips would then offer override classes for custom lines.

- ac5a659: Medusa product and product-type tax overrides now reach the till.

  - `storeSettings` adds an `override:<taxRateId>` key to `taxRatesPpm` for each override rate in the store country's tax region.
  - Each `createMedusaConnector()` instance's `getTaxClass` picks the right key for a product. A product rule beats a type rule, and ties go to Medusa's list order.
  - A host that restores cached settings calls the new `hydrateMedusaTaxOverrides(connector, settings)`. If the overrides cannot be indexed, `getTaxClass` throws instead of charging the default rate.
  - The region's default rate stays the default even when it carries rules.
  - Province tax regions and shipping-option overrides are not applied yet.
  - The static `medusaProductTraits` export has no `getTaxClass`.

- 32210de: Medusa province tax regions now apply at the till's stock location.

  - `createMedusaConnector({ stockLocationId })` reads that location's address. Medusa taxes a till order on that address.
  - When the address province has its own tax region in the store country, `taxRatesPpm` and `getTaxClass` follow Medusa's ranking. Province rules come first, then the province default, then country rules, then the country default.
  - A combinable province rate adds the country's best rate for the product. The key for that case is `override:<provinceRateId>+<countryRateId>`, and its label reads "<province name> + <country name>".
  - Settings are the same as before in four cases: no stock location id, no province on the address, no matching province region, or a location in another country.
  - The province, the default rate ids and the combinable rate ids travel in `pricingContext`, so `hydrateMedusaTaxOverrides` restores the same classes from cached settings.

- 387cce3: The Medusa product traits add `getTerms`. It returns each product tag as a term in a Tag group, in the product's order, using the tag's value as its name. With `showFilterBar` and `termPills`, Catalogue now shows a Tag pill for Medusa stores (#1238). Tags without a value are left out. Collections are not terms yet.
- 6e6e00b: `StoreOrderRefund` gains an optional `refundedAt`: when the store recorded the refund, as an ISO 8601 UTC instant (#1961).

  | Connector   | Source of `refundedAt`                                            |
  | ----------- | ----------------------------------------------------------------- |
  | Medusa      | the refund's `created_at`                                         |
  | Vendure     | the refund's `createdAt`. The order query now selects that field. |
  | WooCommerce | not filled yet (#2352)                                            |

  An unreadable date leaves the field out and never makes the order unreadable.

### Patch Changes

- Updated dependencies [ac5a659]
- Updated dependencies [652c54a]
- Updated dependencies [6e6e00b]
- Updated dependencies [f8dd4c7]
  - @tallyui/core@6.29.0

## 6.28.0

### Patch Changes

- @tallyui/core@6.28.0

## 6.27.0

### Patch Changes

- @tallyui/core@6.27.0

## 6.26.0

### Patch Changes

- Updated dependencies [86ac3d5]
  - @tallyui/core@6.26.0

## 6.25.0

### Patch Changes

- 01995a9: A request that gets no response from the Medusa server now reads as offline. The admin GET, order edit, calculated prices, store settings and product sync requests tag a fetch rejection with `noResponse` from `@tallyui/core`, so `neutralFailureClass` answers `offline` instead of `null`. An abort or timeout passes through unchanged. Customers, orders, product edit, capabilities, sign-in and display signalling already turned a rejection into their own error and are unchanged.
  - @tallyui/core@6.25.0

## 6.24.0

### Minor Changes

- 73afdd1: `StoreOrder` gains optional `billingAddress` and `shippingAddress` fields (`CustomerAddress`), which hold the order's own addresses as the store records them. A field is absent when the store has no address or the connector does not read it; it is never an empty object. `StoreOrder.shipping`, the order's shipping charges, is unchanged.

  `toMedusaStoreOrder` maps Medusa's `billing_address` and `shipping_address`, and the Medusa orders connector now asks for both whenever it lists or reads orders. The WooCommerce and Vendure connectors do not map addresses yet.

### Patch Changes

- Updated dependencies [efaf122]
- Updated dependencies [73afdd1]
  - @tallyui/core@6.24.0

## 6.23.1

### Patch Changes

- @tallyui/core@6.23.1

## 6.23.0

### Patch Changes

- @tallyui/core@6.23.0

## 6.22.0

### Patch Changes

- @tallyui/core@6.22.0

## 6.21.0

### Patch Changes

- @tallyui/core@6.21.0

## 6.20.0

### Patch Changes

- @tallyui/core@6.20.0

## 6.19.0

### Patch Changes

- Updated dependencies [1e9ae2f]
  - @tallyui/core@6.19.0

## 6.18.0

### Patch Changes

- Updated dependencies [955a25a]
  - @tallyui/core@6.18.0

## 6.17.0

### Patch Changes

- @tallyui/core@6.17.0

## 6.16.1

### Patch Changes

- @tallyui/core@6.16.1

## 6.16.0

### Patch Changes

- @tallyui/core@6.16.0

## 6.15.0

### Patch Changes

- @tallyui/core@6.15.0

## 6.14.0

### Patch Changes

- Updated dependencies [2e79454]
  - @tallyui/core@6.14.0

## 6.13.0

### Patch Changes

- Updated dependencies [5c3bccf]
  - @tallyui/core@6.13.0

## 6.12.0

### Patch Changes

- @tallyui/core@6.12.0

## 6.11.0

### Patch Changes

- Updated dependencies [7b6c54f]
  - @tallyui/core@6.11.0

## 6.10.0

### Minor Changes

- 01a79b3: Allow admin users to edit an order's existing billing or shipping address without changing its country.

### Patch Changes

- Updated dependencies [f7b42e3]
- Updated dependencies [3538b16]
- Updated dependencies [2d55198]
- Updated dependencies [2a78fea]
- Updated dependencies [776aa1e]
  - @tallyui/core@6.10.0

## 6.9.1

### Patch Changes

- @tallyui/core@6.9.1

## 6.9.0

### Patch Changes

- @tallyui/core@6.9.0

## 6.8.0

### Patch Changes

- 648da7b: Every request goes through `SyncContext.fetch` when the host passes one (it was ignored on `@tallyui/connector-medusa`, `@tallyui/connector-vendure` and `@tallyui/connector-shopify`). This includes Medusa's customer search, create, get and update, and the capability re-read on Medusa and Vendure.
- Updated dependencies [39168da]
- Updated dependencies [e6d40a2]
- Updated dependencies [96af8f8]
- Updated dependencies [412f0c1]
  - @tallyui/core@6.8.0

## 6.7.0

### Patch Changes

- Updated dependencies [eb656a2]
  - @tallyui/core@6.7.0

## 6.6.0

### Minor Changes

- 50fc580: `readCapabilities` maps the MedusaPOS plugin's `/info` `chargeTaxMode: true` (contract 15) to `ServerCapabilities.chargeTaxMode`, so a Medusa till sends a fee's and a shipping charge's own `amountIncludesTax`; any other value is ignored with a warning (#1591).

### Patch Changes

- Updated dependencies [2563bae]
- Updated dependencies [2b323bb]
  - @tallyui/core@6.6.0

## 6.5.0

### Patch Changes

- @tallyui/core@6.5.0

## 6.4.0

### Patch Changes

- @tallyui/core@6.4.0

## 6.3.0

### Patch Changes

- Updated dependencies [6b6a030]
  - @tallyui/core@6.3.0

## 6.2.0

### Patch Changes

- Updated dependencies [2e92422]
  - @tallyui/core@6.2.0

## 6.1.0

### Patch Changes

- 2efd422: connector-medusa reads `cashRounding: true` from `/tally/v1/info` into `ServerCapabilities.cashRounding`, so a Medusa store that carries order.create's `cashRoundings` switches on the till's cash rounding (ADR-094). Any other present value is ignored with a warning.
- Updated dependencies [788868e]
  - @tallyui/core@6.1.0

## 6.0.0

### Patch Changes

- Updated dependencies [a2b7192]
  - @tallyui/core@6.0.0

## 5.13.0

### Patch Changes

- @tallyui/core@5.13.0

## 5.12.0

### Patch Changes

- @tallyui/core@5.12.0

## 5.11.0

### Minor Changes

- 15b4f15: The admin-user connector adds `searchCustomersPage`, which returns a page of customers with the store's total count. An empty query now lists the first page of customers instead of returning none, and search results include the default billing and shipping addresses.

### Patch Changes

- @tallyui/core@5.11.0

## 5.10.0

### Patch Changes

- @tallyui/core@5.10.0

## 5.9.1

### Patch Changes

- 32a7884: Customers from the Medusa connector carry `createdAt`, the store's `created_at` (#1237).
  - @tallyui/core@5.9.1

## 5.9.0

### Patch Changes

- Updated dependencies [089be5c]
  - @tallyui/core@5.9.0

## 5.8.0

### Minor Changes

- b9381a5: Core adds optional display token renewal and its reference server and contract cases (ADR-096).
  The Medusa connector implements the display token renewal route (ADR-096).

### Patch Changes

- Updated dependencies [b9381a5]
  - @tallyui/core@5.8.0

## 5.7.0

### Minor Changes

- 3a3fb75: The admin-user Medusa connector implements `productEdit` for a variant's base price in the till currency (ADR-095).
  An edit is saved only when the store's answer shows every other price as read and the edited price at the amount sent; otherwise it rejects with `ProductEditPricesChangedError`.

### Patch Changes

- Updated dependencies [498c8f7]
  - @tallyui/core@5.7.0

## 5.6.1

### Patch Changes

- @tallyui/core@5.6.1

## 5.6.0

### Patch Changes

- @tallyui/core@5.6.0

## 5.5.0

### Patch Changes

- Updated dependencies [488a2d9]
- Updated dependencies [a26b6d0]
- Updated dependencies [fcb0216]
- Updated dependencies [251ab2d]
  - @tallyui/core@5.5.0

## 5.4.0

### Patch Changes

- 6d303af: A till refund the MedusaPOS plugin reports with no lines (shipping or adjustment only) now reaches the till as known, empty lines rather than unknown (medusapos#644).
  An order whose plugin row names the same refund twice gets no refund lines.
  - @tallyui/core@5.4.0

## 5.3.0

### Patch Changes

- Updated dependencies [9943567]
  - @tallyui/core@5.3.0

## 5.2.0

### Minor Changes

- 7cff720: Refunds price from an order line's as-sold figures when the store sends them: `StoreOrderLine` gains optional `soldTotalMinor`, `soldTaxMinor` and `returnedQuantity`, which connector-medusa maps from MedusaPOS plugin contract 7. A connector may declare `lineTotalsShrinkOnReturn` (connector-medusa does); the refund form then refuses a partial refund of a line without sold figures and asks for the store plugin to be updated. New `useOptionalConnector()`. Other connectors are unchanged. The medusapos app must pass the store's own rejection message (money_drift) on to the cashier: reject the refund form's confirm with an Error carrying that message, or pass it as `error`, and the form shows it as written.

### Patch Changes

- Updated dependencies [429e1ae]
- Updated dependencies [fd25afd]
- Updated dependencies [7cff720]
  - @tallyui/core@5.2.0

## 5.1.0

### Patch Changes

- Updated dependencies [2ef5a3d]
- Updated dependencies [b1962cf]
- Updated dependencies [aba5fd7]
- Updated dependencies [93fb2b9]
  - @tallyui/core@5.1.0

## 5.0.0

### Minor Changes

- dd1ca32: connector-medusa: customer display signalling client (`medusaDisplaySignalling`) for the medusapos plugin's `/tally/v1` display routes (ADR-085).
- 96f8789: Reads per-refund lines from the MedusaPOS plugin at contract 6; a failed plugin read leaves refunds without lines (#1324).

### Patch Changes

- d264c18: connector-medusa: a header value `Headers` refuses (ctx auth, device key, display token) is now refused as `network` without sending and without the value in any error, and a body JSON cannot serialise is refused as `too_large`, which the pos retry does not re-send.
- Updated dependencies [501e189]
- Updated dependencies [bfab53c]
- Updated dependencies [86f3d40]
- Updated dependencies [96f8789]
- Updated dependencies [d104073]
- Updated dependencies [2ebf613]
- Updated dependencies [8e15960]
- Updated dependencies [837bb5f]
- Updated dependencies [710b62f]
- Updated dependencies [04c375d]
- Updated dependencies [e5c8503]
- Updated dependencies [1704c9d]
- Updated dependencies [eda38cf]
  - @tallyui/core@5.0.0

## 4.2.0

### Patch Changes

- @tallyui/core@4.2.0

## 4.1.0

### Patch Changes

- @tallyui/core@4.1.0

## 4.0.1

### Patch Changes

- @tallyui/core@4.0.1

## 4.0.0

### Minor Changes

- 28ba50e: Store settings list every tax region's rates as `allTaxRates`, with rate rules. Display only; the cart's rate is unchanged.
- 9dc9ce3: Order history for Medusa (ADR-081): `createMedusaAdminUserConnector()` now has `listOrders`, `getOrders` and `orderFilters` (`status`, `customerId`, `dateRange`), read from the admin API (`GET /admin/orders`). Money is converted exactly from Medusa's major-unit amounts, and a refunded order reads as sold, with its refunds beside it. New exports: `createMedusaOrders`, `toMedusaStoreOrder`, `MEDUSA_ORDER_FILTERS`.
- 870f16a: At MedusaPOS plugin contract 4, the Medusa connector's `listOrders` sends `allChannels=true` on the plugin orders route, so register filters and display-number searches read every sales channel, like the admin list. Contract 3 is unchanged and stays scoped to the till's channel (#1125). `MEDUSA_ALL_CHANNELS_PLUGIN_CONTRACT` names the contract.
- 82ec063: `ServerCapabilities.pluginContract` carries `/tally/v1/info`'s top-level `pluginContract`. The Medusa connector's `listOrders` sends register filters and 1-6 digit searches (display numbers) through the MedusaPOS plugin's `GET /tally/v1/orders` at plugin contract 3, reading the rows from the admin API so every order maps the same way; `medusaOrderFilters(capabilities)` gives the filter fields a store honours (#1114).

### Patch Changes

- 1b9f3e0: Internal tidy: the WooCommerce order, customer and order-push code use `WCPOS_UUID_META_KEY` instead of spelling the meta key, and stale doc comments are corrected (the Woo coupon order.create version, Medusa's ignored `maxPages` advice, the errors Vendure's `gql` throws). Behaviour unchanged.
- 568ee6c: Internal tidy: the Admin API reads in the product and variant feeds and the id, price and stock reconcilers share one GET helper, and the price fingerprint builds its base-price entries in one place. Behaviour unchanged.
- Updated dependencies [fae1b1a]
- Updated dependencies [028c0e3]
- Updated dependencies [3942708]
- Updated dependencies [81198d2]
- Updated dependencies [fed2ec4]
- Updated dependencies [1f40158]
- Updated dependencies [bc9a686]
- Updated dependencies [c9403ce]
- Updated dependencies [e928f11]
- Updated dependencies [ac46fa5]
- Updated dependencies [c83dcda]
- Updated dependencies [b6e936c]
- Updated dependencies [d034d9f]
- Updated dependencies [82ec063]
- Updated dependencies [e48cac6]
- Updated dependencies [ccb28e1]
- Updated dependencies [1821a2c]
- Updated dependencies [74191f9]
- Updated dependencies [0eb7640]
- Updated dependencies [f5a739f]
- Updated dependencies [3b25108]
- Updated dependencies [61846d3]
- Updated dependencies [7a6075b]
- Updated dependencies [2cb63cb]
- Updated dependencies [6e191c9]
- Updated dependencies [2bdae98]
- Updated dependencies [f51a692]
- Updated dependencies [28ba50e]
- Updated dependencies [c9201a2]
- Updated dependencies [a171cf5]
- Updated dependencies [cc6f6cf]
- Updated dependencies [23a6813]
  - @tallyui/core@4.0.0

## 3.20.1

### Patch Changes

- @tallyui/core@3.20.1

## 3.20.0

### Patch Changes

- Updated dependencies [749894f]
- Updated dependencies [5f3475b]
  - @tallyui/core@3.20.0

## 3.19.0

### Patch Changes

- Updated dependencies [a3387fc]
- Updated dependencies [1af7329]
- Updated dependencies [434c143]
- Updated dependencies [a15835f]
- Updated dependencies [f819768]
- Updated dependencies [2e691f2]
- Updated dependencies [3a6eb07]
- Updated dependencies [41aa864]
  - @tallyui/core@3.19.0

## 3.18.0

### Patch Changes

- Updated dependencies [455c39f]
  - @tallyui/core@3.18.0

## 3.17.0

### Patch Changes

- @tallyui/core@3.17.0

## 3.16.0

### Patch Changes

- @tallyui/core@3.16.0

## 3.15.0

### Patch Changes

- Updated dependencies [c2319ab]
  - @tallyui/core@3.15.0

## 3.14.0

### Patch Changes

- Updated dependencies [c2319ab]
  - @tallyui/core@3.14.0

## 3.13.0

### Minor Changes

- 135eda4: `CustomerServiceError` now has an optional `status`: the HTTP status the store answered with, or undefined when no response came. The WooCommerce, Medusa and Vendure connectors set it, so a retry can check the status instead of parsing the message.
- 5707be4: The Medusa admin-user connector can now edit a customer: `updateCustomer` saves the customer's own fields and replaces their default billing and shipping addresses in Medusa's address book. Customers read with their addresses now carry `billing` and `shipping`.

### Patch Changes

- Updated dependencies [73387ab]
- Updated dependencies [0bf0072]
- Updated dependencies [135eda4]
- Updated dependencies [dfda46e]
- Updated dependencies [7e12633]
- Updated dependencies [c31eef8]
- Updated dependencies [9f04b1b]
- Updated dependencies [80c7a6b]
  - @tallyui/core@3.13.0

## 3.12.0

### Patch Changes

- Updated dependencies [b1397a3]
- Updated dependencies [e32dda1]
  - @tallyui/core@3.12.0

## 3.11.0

### Patch Changes

- Updated dependencies [916055f]
- Updated dependencies [1cebe19]
  - @tallyui/core@3.11.0

## 3.10.0

> **Storage, one way: `pos_orders` moves from schema version 8 to 9.** Every stored order is kept byte for byte, but a till that goes back to a build on version 8 shows no orders and sends none of its pending ones until it is upgraded again. Nothing is deleted.

### Patch Changes

- Updated dependencies [f50fca2]
- Updated dependencies [38d3032]
  - @tallyui/core@3.10.0

## 3.9.2

### Patch Changes

- Updated dependencies [fc37285]
  - @tallyui/core@3.9.2

## 3.9.1

### Patch Changes

- @tallyui/core@3.9.1

## 3.9.0

### Patch Changes

- c1bf800: Every exports entry gains a `default` condition so CommonJS and `require`-condition resolvers (Node `require`, webpack, Snack's bundler) resolve the packages; `smoke:pack` checks `require.resolve` for every entry.
- Updated dependencies [39a4583]
- Updated dependencies [c1bf800]
- Updated dependencies [3e2245a]
- Updated dependencies [a3dc028]
- Updated dependencies [006cfb2]
- Updated dependencies [19093c2]
  - @tallyui/core@3.9.0

## 3.8.0

### Patch Changes

- Updated dependencies [6158b2a]
  - @tallyui/core@3.8.0

## 3.7.1

### Patch Changes

- @tallyui/core@3.7.1

## 3.7.0

### Patch Changes

- @tallyui/core@3.7.0

## 3.6.0

### Patch Changes

- Updated dependencies [2894a59]
  - @tallyui/core@3.6.0

## 3.5.3

### Patch Changes

- @tallyui/core@3.5.3

## 3.5.2

### Patch Changes

- @tallyui/core@3.5.2

## 3.5.1

### Patch Changes

- @tallyui/core@3.5.1

## 3.5.0

### Minor Changes

- a5b432e: Products report flat categories with string ids through the new optional `getCategories` trait (WooCommerce and Medusa categories, Vendure collections, Shopify product type). `@tallyui/pos` adds `productCategories`, `listCategories` and `inCategory`, which fall back to `getCategoryNames` for connectors without the trait.

### Patch Changes

- Updated dependencies [a5b432e]
  - @tallyui/core@3.5.0

## 3.4.0

### Patch Changes

- @tallyui/core@3.4.0

## 3.3.0

### Patch Changes

- Updated dependencies [820b8c2]
- Updated dependencies [fcace3b]
- Updated dependencies [9f7cffe]
- Updated dependencies [c7aa412]
- Updated dependencies [611ce1c]
- Updated dependencies [585af9b]
- Updated dependencies [71be352]
  - @tallyui/core@3.3.0

## 3.2.1

### Patch Changes

- @tallyui/core@3.2.1

## 3.2.0

### Patch Changes

- @tallyui/core@3.2.0

## 3.1.1

### Patch Changes

- Updated dependencies [63a7431]
  - @tallyui/core@3.1.1

## 3.1.0

### Patch Changes

- @tallyui/core@3.1.0

## 3.0.4

### Patch Changes

- b10c3e2: Faster first catalogue sync: 250-product admin pages and up to 3 concurrent store-API price requests per page (ADR-074).
  - @tallyui/core@3.0.4

## 3.0.3

### Patch Changes

- @tallyui/core@3.0.3

## 3.0.2

### Patch Changes

- @tallyui/core@3.0.2

## 3.0.1

### Patch Changes

- @tallyui/core@3.0.1

## 3.0.0

### Minor Changes

- faa7cda: Expose ConnectorUnauthorizedError for expired or rejected stored credentials in Vendure and Medusa requests.
- 0d04d13: Add neutral Customer, CustomerInput and CustomerServiceError exports and optional online-only customer search, create and get connector methods.

  Implement customer search, create and get for Medusa's admin-user connector.

- 457162d: **One reconcile feed per store session** (#307, a release gate). The WooCommerce and Medusa reconcile feeds were module-level singletons, so after a store switch in one runtime, store A's queued tombstones and refetches could reach store B's database.

  - **New factories.** `createWooCommerceConnector()`, `createMedusaConnector()` and `createMedusaAdminUserConnector()` each build their own feed; `createVendureConnector(options)` already did. **Build a connector per store session**, anew on each sign-in or store change.
  - **Deprecated exports.** `woocommerceConnector`, `medusaConnector`, `medusaAdminUserConnector` and `vendureConnector` are deprecated: one instance for the whole app can leak queued reconcile work across stores. **They are removed in 4.0.**
  - **A development warning.** `startReplication` warns once when the same adapter object replicates into two collections at once.
  - **Refetch budget by requests.** `refetchBatchSize` on the reconcile adapters makes a page that enqueues `n` refetches take `ceil(n / refetchBatchSize)` request-budget slots (WooCommerce 100, Medusa 100, Vendure 1,000).
  - **WooCommerce 426 errors.** A foreign (non-WCPOS) 426 keeps the store's `code` beside its message, and the message is capped at 200 characters.

- 7d1bc98: Add `parseTaxRounding` and `parseInfoCapabilities`, which read `/tally/v1/info` including its top-level `taxRounding` (#287). The Medusa connector's capability read now carries the store's `taxRounding`.

### Patch Changes

- eb5a032: A `/tally/v1/info` answer that says nothing about the store no longer means the default tax rounding (a follow-up to #339).

  - **Unknown:** a 2xx that is not JSON, and a `taxRounding` value that is present but malformed, now read as "unknown" (`undefined`), like a network failure or a 5xx. The till's store settings wait and retry instead of selling on a guessed rounding.
  - **Unchanged:** a 404 still means an older plugin (`orderCreate: 1`, the default rounding), and so does a well-formed body with no `taxRounding` key.
  - **Type change:** `parseInfoCapabilities` now returns `ServerCapabilities | undefined`. It is `undefined` when the body carries a malformed `taxRounding`.

- 2ecaa36: A replication adapter can set `pull.batchSize`, and the Medusa connector pulls 500 products per page.
- d225c58: Internal `@tallyui/*` peer dependencies are published as a caret range (for example `^2.1.0`) instead of an exact version. The packages still release together at one version.
- 222543b: Add `RegisterCommandType`, `RegisterCommandEnvelope` and `AnyCommandEnvelope`, register payloads and results, and the register server capability. `CommandType` and `CommandEnvelope` are unchanged.

  Record the local `register_commands` ledger through `reconcileRegisterCommands`, gated in `useRegisterSession` by its new `commands` and `capabilities` options. Commands are recorded but not sent. Medusa reads the `register` contract.

- 6673faf: RxDB 17.5.0.

  - **`@tallyui/storage-sqlite`:**
    - Its `rxdb-premium` peer is now `17.5.0`. Apps install `rxdb-premium@17.5.0` together with `rxdb@17.5.0`.
    - Its storages set RxDB 17's premium flag at import and when called, so the 13-collection cap never applies.
  - **`@tallyui/pos`:**
    - Its `rxdb` peer is now `~17.5.0`.
    - Opening `pos_orders` rejects with `PosOrderOpenClosedError` when the database closes during a migration: RxDB 17.5.0 cancels the migration on close. The open first waits for any write already in flight, so none reaches a closed store.
    - An open that needs no migration resolves only once RxDB allows writes, so a sale saved straight after it is never refused with COL25.
  - **`@tallyui/database`:**
    - `createTallyDatabase` returns an RxDB 17 database.
    - In development it adds RxDB's dev-mode plugin when a database is created, not at import.
  - **Stored data:** a till's SQLite data written by RxDB 16.21.1 opens unchanged under 17.5.0, and migrates its schema versions.

  **Upgrade notes**

  - **Storage is one-way.** Once a till has opened this version, `pos_orders` is at schema version 4, and an older build
    (such as `@tallyui/pos` 2.0.0 on RxDB 16.21.1) opens it without an error but shows no orders, so it sends none of the
    pending ones until the till is upgraded again. Nothing is deleted: the next upgrade recovers every order, including a
    sale rung during the rollback. Never roll an app back across this version, and never re-ring sales it hides: a
    re-rung sale is a second sale, and the upgrade sends both. See ADR-069 in `docs/DECISIONS.md`.
  - Web apps ship the 17.5.0 storage worker with the 17.5.0 main thread. A cached 16.x worker with a 17.5.0 main
    thread is untested and unsupported.
  - Apps pin `rxdb` and `rxdb-premium` to exactly `17.5.0`.
  - RxDB 17 defaults a replication's `toggleOnDocumentVisible` to true (16.21.1: false). It then resyncs when the tab
    becomes visible, and no longer simulates activity to keep a hidden tab awake, so a browser may throttle a hidden
    tab's pull. RxDB pauses a hidden tab's replication only when that tab isn't the leader; a single-instance database
    is always the leader (read in 17.5.0's `plugins/replication` source, not tested).

- 8cf3ea4: A till tells "sign in again" apart from "signed in, but not allowed" (found by the Medusa POS app's adoption).

  - **`ConnectorUnauthorizedError.status`** is now required, typed `401 | 403`, and set by meaning at every connector.
    - `401`: the credentials are not accepted, so sign in again. `code: 'unauthorized'`, fixed by the till.
    - `403`: the till is signed in but not allowed. `code: 'forbidden'`, fixed by the store.
    - Vendure answers a signed-out session with 403 too. Its connector checks who is signed in first, so a confirmed sign-out is always `401`.
  - **A 403 on the pull** gives the `forbidden` notice, never a sign-out. The pull retries on the store schedule and clears by itself once the store owner grants the permission. SyncStatus shows "Products aren't updating: your account isn't allowed to do this on this store." with "You can keep selling. Ask the store owner."
  - **The customer picker** shows "Your account isn't allowed to do this on this store. Ask the store owner." for a 403, instead of asking the cashier to sign in again.

- Updated dependencies [4de75c2]
- Updated dependencies [894b6ae]
- Updated dependencies [04905ef]
- Updated dependencies [faa7cda]
- Updated dependencies [9f34416]
- Updated dependencies [fb57e1d]
- Updated dependencies [898e98b]
- Updated dependencies [75c5dce]
- Updated dependencies [ba63f04]
- Updated dependencies [0d04d13]
- Updated dependencies [78d324e]
- Updated dependencies [7fee0c1]
- Updated dependencies [24b74fd]
- Updated dependencies [eb5a032]
- Updated dependencies [54ee98a]
- Updated dependencies [27d736e]
- Updated dependencies [e59ebec]
- Updated dependencies [2ecaa36]
- Updated dependencies [901fa66]
- Updated dependencies [bf2d805]
- Updated dependencies [ca0beac]
- Updated dependencies [af623c9]
- Updated dependencies [ef2f64e]
- Updated dependencies [5c90aed]
- Updated dependencies [668f71f]
- Updated dependencies [457162d]
- Updated dependencies [222543b]
- Updated dependencies [8141c1c]
- Updated dependencies [ce4f796]
- Updated dependencies [6673faf]
- Updated dependencies [c48e1dd]
- Updated dependencies [1f4d0ab]
- Updated dependencies [5ed6281]
- Updated dependencies [5a204a9]
- Updated dependencies [7d1bc98]
- Updated dependencies [3cf5452]
- Updated dependencies [8cf3ea4]
- Updated dependencies [e15f389]
- Updated dependencies [ddd9e85]
  - @tallyui/core@3.0.0

## 3.0.0-next.2

### Patch Changes

- Updated dependencies [[`c48e1dd`](https://github.com/TallyUI/tallyui/commit/c48e1dd808622191fb97104ecd58cc8cde7dde0d), [`3cf5452`](https://github.com/TallyUI/tallyui/commit/3cf5452ba0f6a2f25e88c230201d0e0e68e2e5b5)]:
  - @tallyui/core@3.0.0-next.2

## 3.0.0-next.1

### Patch Changes

- [#341](https://github.com/TallyUI/tallyui/pull/341) [`eb5a032`](https://github.com/TallyUI/tallyui/commit/eb5a0322fe11b55e9158fb3374be14a12ac6b78b) Thanks [@kilbot](https://github.com/kilbot)! - A `/tally/v1/info` answer that says nothing about the store no longer means the default tax rounding (a follow-up to #339).

  - **Unknown:** a 2xx that is not JSON, and a `taxRounding` value that is present but malformed, now read as "unknown" (`undefined`), like a network failure or a 5xx. The till's store settings wait and retry instead of selling on a guessed rounding.
  - **Unchanged:** a 404 still means an older plugin (`orderCreate: 1`, the default rounding), and so does a well-formed body with no `taxRounding` key.
  - **Type change:** `parseInfoCapabilities` now returns `ServerCapabilities | undefined`. It is `undefined` when the body carries a malformed `taxRounding`.

- [#342](https://github.com/TallyUI/tallyui/pull/342) [`8cf3ea4`](https://github.com/TallyUI/tallyui/commit/8cf3ea4a442a67ff0b229a6498503fd8b65a2ae5) Thanks [@kilbot](https://github.com/kilbot)! - A till tells "sign in again" apart from "signed in, but not allowed" (found by the Medusa POS app's adoption).

  - **`ConnectorUnauthorizedError.status`** is now required, typed `401 | 403`, and set by meaning at every connector.
    - `401`: the credentials are not accepted, so sign in again. `code: 'unauthorized'`, fixed by the till.
    - `403`: the till is signed in but not allowed. `code: 'forbidden'`, fixed by the store.
    - Vendure answers a signed-out session with 403 too. Its connector checks who is signed in first, so a confirmed sign-out is always `401`.
  - **A 403 on the pull** gives the `forbidden` notice, never a sign-out. The pull retries on the store schedule and clears by itself once the store owner grants the permission. SyncStatus shows "Products aren't updating: your account isn't allowed to do this on this store." with "You can keep selling. Ask the store owner."
  - **The customer picker** shows "Your account isn't allowed to do this on this store. Ask the store owner." for a 403, instead of asking the cashier to sign in again.

- Updated dependencies [[`7fee0c1`](https://github.com/TallyUI/tallyui/commit/7fee0c19d57eb45130549101e5dd32cf593fdeea), [`eb5a032`](https://github.com/TallyUI/tallyui/commit/eb5a0322fe11b55e9158fb3374be14a12ac6b78b), [`8cf3ea4`](https://github.com/TallyUI/tallyui/commit/8cf3ea4a442a67ff0b229a6498503fd8b65a2ae5), [`e15f389`](https://github.com/TallyUI/tallyui/commit/e15f389e077a535b06a65e00c3989e7a652d7990), [`ddd9e85`](https://github.com/TallyUI/tallyui/commit/ddd9e85008f43e780cc0ee3754463eb7aa819a2a)]:
  - @tallyui/core@3.0.0-next.1

## 3.0.0-next.0

### Minor Changes

- [#196](https://github.com/TallyUI/tallyui/pull/196) [`faa7cda`](https://github.com/TallyUI/tallyui/commit/faa7cda925c6ca52e47357bd09d920813051c62b) Thanks [@kilbot](https://github.com/kilbot)! - Expose ConnectorUnauthorizedError for expired or rejected stored credentials in Vendure and Medusa requests.

- [#204](https://github.com/TallyUI/tallyui/pull/204) [`0d04d13`](https://github.com/TallyUI/tallyui/commit/0d04d13eff8a3bf7aed7cf747464e145a74dea35) Thanks [@kilbot](https://github.com/kilbot)! - Add neutral Customer, CustomerInput and CustomerServiceError exports and optional online-only customer search, create and get connector methods.

  Implement customer search, create and get for Medusa's admin-user connector.

- [#315](https://github.com/TallyUI/tallyui/pull/315) [`457162d`](https://github.com/TallyUI/tallyui/commit/457162d04dcd3c6f588cdb6ab90efea36081f4df) Thanks [@kilbot](https://github.com/kilbot)! - **One reconcile feed per store session** (#307, a release gate). The WooCommerce and Medusa reconcile feeds were module-level singletons, so after a store switch in one runtime, store A's queued tombstones and refetches could reach store B's database.

  - **New factories.** `createWooCommerceConnector()`, `createMedusaConnector()` and `createMedusaAdminUserConnector()` each build their own feed; `createVendureConnector(options)` already did. **Build a connector per store session**, anew on each sign-in or store change.
  - **Deprecated exports.** `woocommerceConnector`, `medusaConnector`, `medusaAdminUserConnector` and `vendureConnector` are deprecated: one instance for the whole app can leak queued reconcile work across stores. **They are removed in 4.0.**
  - **A development warning.** `startReplication` warns once when the same adapter object replicates into two collections at once.
  - **Refetch budget by requests.** `refetchBatchSize` on the reconcile adapters makes a page that enqueues `n` refetches take `ceil(n / refetchBatchSize)` request-budget slots (WooCommerce 100, Medusa 100, Vendure 1,000).
  - **WooCommerce 426 errors.** A foreign (non-WCPOS) 426 keeps the store's `code` beside its message, and the message is capped at 200 characters.

- [#322](https://github.com/TallyUI/tallyui/pull/322) [`7d1bc98`](https://github.com/TallyUI/tallyui/commit/7d1bc98b842258d67f6d5d380bc925e16e649ca2) Thanks [@kilbot](https://github.com/kilbot)! - Add `parseTaxRounding` and `parseInfoCapabilities`, which read `/tally/v1/info` including its top-level `taxRounding` (#287). The Medusa connector's capability read now carries the store's `taxRounding`.

### Patch Changes

- [#192](https://github.com/TallyUI/tallyui/pull/192) [`2ecaa36`](https://github.com/TallyUI/tallyui/commit/2ecaa3661eae0ad8ec5d0ce3a344dc24262f387b) Thanks [@kilbot](https://github.com/kilbot)! - A replication adapter can set `pull.batchSize`, and the Medusa connector pulls 500 products per page.

- [#186](https://github.com/TallyUI/tallyui/pull/186) [`d225c58`](https://github.com/TallyUI/tallyui/commit/d225c5819954f7c3e91e0c9180cb634530304061) Thanks [@kilbot](https://github.com/kilbot)! - Internal `@tallyui/*` peer dependencies are published as a caret range (for example `^2.1.0`) instead of an exact version. The packages still release together at one version.

- [#188](https://github.com/TallyUI/tallyui/pull/188) [`222543b`](https://github.com/TallyUI/tallyui/commit/222543b8c9130d2c79a294603195940143bd611c) Thanks [@kilbot](https://github.com/kilbot)! - Add `RegisterCommandType`, `RegisterCommandEnvelope` and `AnyCommandEnvelope`, register payloads and results, and the register server capability. `CommandType` and `CommandEnvelope` are unchanged.

  Record the local `register_commands` ledger through `reconcileRegisterCommands`, gated in `useRegisterSession` by its new `commands` and `capabilities` options. Commands are recorded but not sent. Medusa reads the `register` contract.

- [#223](https://github.com/TallyUI/tallyui/pull/223) [`6673faf`](https://github.com/TallyUI/tallyui/commit/6673fafcc682e825c94cfc66932da07cabd24e35) Thanks [@kilbot](https://github.com/kilbot)! - RxDB 17.5.0.

  - **`@tallyui/storage-sqlite`:**
    - Its `rxdb-premium` peer is now `17.5.0`. Apps install `rxdb-premium@17.5.0` together with `rxdb@17.5.0`.
    - Its storages set RxDB 17's premium flag at import and when called, so the 13-collection cap never applies.
  - **`@tallyui/pos`:**
    - Its `rxdb` peer is now `~17.5.0`.
    - Opening `pos_orders` rejects with `PosOrderOpenClosedError` when the database closes during a migration: RxDB 17.5.0 cancels the migration on close. The open first waits for any write already in flight, so none reaches a closed store.
    - An open that needs no migration resolves only once RxDB allows writes, so a sale saved straight after it is never refused with COL25.
  - **`@tallyui/database`:**
    - `createTallyDatabase` returns an RxDB 17 database.
    - In development it adds RxDB's dev-mode plugin when a database is created, not at import.
  - **Stored data:** a till's SQLite data written by RxDB 16.21.1 opens unchanged under 17.5.0, and migrates its schema versions.

  **Upgrade notes**

  - **Storage is one-way.** Once a till has opened this version, `pos_orders` is at schema version 4, and an older build
    (such as `@tallyui/pos` 2.0.0 on RxDB 16.21.1) opens it without an error but shows no orders, so it sends none of the
    pending ones until the till is upgraded again. Nothing is deleted: the next upgrade recovers every order, including a
    sale rung during the rollback. Never roll an app back across this version, and never re-ring sales it hides: a
    re-rung sale is a second sale, and the upgrade sends both. See ADR-069 in `docs/DECISIONS.md`.
  - Web apps ship the 17.5.0 storage worker with the 17.5.0 main thread. A cached 16.x worker with a 17.5.0 main
    thread is untested and unsupported.
  - Apps pin `rxdb` and `rxdb-premium` to exactly `17.5.0`.
  - RxDB 17 defaults a replication's `toggleOnDocumentVisible` to true (16.21.1: false). It then resyncs when the tab
    becomes visible, and no longer simulates activity to keep a hidden tab awake, so a browser may throttle a hidden
    tab's pull. RxDB pauses a hidden tab's replication only when that tab isn't the leader; a single-instance database
    is always the leader (read in 17.5.0's `plugins/replication` source, not tested).

- Updated dependencies [[`4de75c2`](https://github.com/TallyUI/tallyui/commit/4de75c2e844d53fdbccd40c4ad4d4004a0641f57), [`894b6ae`](https://github.com/TallyUI/tallyui/commit/894b6aec27fcc157e65e68fee1f8134ef201712f), [`04905ef`](https://github.com/TallyUI/tallyui/commit/04905efd0c23a77159ce0682ed34df4567896bf0), [`faa7cda`](https://github.com/TallyUI/tallyui/commit/faa7cda925c6ca52e47357bd09d920813051c62b), [`9f34416`](https://github.com/TallyUI/tallyui/commit/9f34416619db35733ef85d98b225be5c046d12d5), [`fb57e1d`](https://github.com/TallyUI/tallyui/commit/fb57e1d8d97c3e03603a3bcc49470ce73bdb3b6d), [`898e98b`](https://github.com/TallyUI/tallyui/commit/898e98ba31387bbece8b79c5c0cc50d27f8cd3af), [`75c5dce`](https://github.com/TallyUI/tallyui/commit/75c5dced41a1c99da03614304fc87adad4bc684c), [`ba63f04`](https://github.com/TallyUI/tallyui/commit/ba63f04ef725774ec762a34a619534abb3bf2339), [`0d04d13`](https://github.com/TallyUI/tallyui/commit/0d04d13eff8a3bf7aed7cf747464e145a74dea35), [`78d324e`](https://github.com/TallyUI/tallyui/commit/78d324edabe07b30953c7c0c4c1947455c544bb4), [`24b74fd`](https://github.com/TallyUI/tallyui/commit/24b74fdfe39198c124cac707c31106affd7cc93b), [`54ee98a`](https://github.com/TallyUI/tallyui/commit/54ee98a583d5543538fb0641aa322a87e5f8cfaf), [`27d736e`](https://github.com/TallyUI/tallyui/commit/27d736e4ad8cbba835de31fa8492af28d59deea1), [`e59ebec`](https://github.com/TallyUI/tallyui/commit/e59ebecfc580bc5bca706c8e37fc825281a88cef), [`2ecaa36`](https://github.com/TallyUI/tallyui/commit/2ecaa3661eae0ad8ec5d0ce3a344dc24262f387b), [`901fa66`](https://github.com/TallyUI/tallyui/commit/901fa666f4ab345bf07b2d6b38c6e5dc58596f39), [`bf2d805`](https://github.com/TallyUI/tallyui/commit/bf2d805334c83d4f20f408e185add336331de38e), [`ca0beac`](https://github.com/TallyUI/tallyui/commit/ca0beacdafb14f3b5cae7c7593de23ed82b0d2d5), [`af623c9`](https://github.com/TallyUI/tallyui/commit/af623c91f4c4469e9da9740fcea470ec33f6bc5f), [`ef2f64e`](https://github.com/TallyUI/tallyui/commit/ef2f64ec52c1f3048c603de92acab7685bed8fe8), [`5c90aed`](https://github.com/TallyUI/tallyui/commit/5c90aed083d8245e12a645aafa9c9e6a3e7bbc61), [`668f71f`](https://github.com/TallyUI/tallyui/commit/668f71f6cf06af4a41fe686e98546f25e2e191ee), [`457162d`](https://github.com/TallyUI/tallyui/commit/457162d04dcd3c6f588cdb6ab90efea36081f4df), [`222543b`](https://github.com/TallyUI/tallyui/commit/222543b8c9130d2c79a294603195940143bd611c), [`8141c1c`](https://github.com/TallyUI/tallyui/commit/8141c1cb1591a8b8299ffc00fe4f9a77a7cd8289), [`ce4f796`](https://github.com/TallyUI/tallyui/commit/ce4f796aff7c739cb555b61f9a167cc803d8b5c2), [`6673faf`](https://github.com/TallyUI/tallyui/commit/6673fafcc682e825c94cfc66932da07cabd24e35), [`1f4d0ab`](https://github.com/TallyUI/tallyui/commit/1f4d0ab8006f41586740195831aaa0c9adc17f15), [`5ed6281`](https://github.com/TallyUI/tallyui/commit/5ed62816fe28a3ef3b001600b9d6a08de22d4a7e), [`5a204a9`](https://github.com/TallyUI/tallyui/commit/5a204a949e33f53d6087845d59e4bab1fe4a1474), [`7d1bc98`](https://github.com/TallyUI/tallyui/commit/7d1bc98b842258d67f6d5d380bc925e16e649ca2)]:
  - @tallyui/core@3.0.0-next.0

## 2.0.0

### Major Changes

- [#15](https://github.com/TallyUI/tallyui/pull/15) [`807d8da`](https://github.com/TallyUI/tallyui/commit/807d8dafc973fa7d48ca564da0a5d41935b66f8f) Thanks [@kilbot](https://github.com/kilbot)! - Product replication adapters are now pull-only. The `push` handler is removed from `medusaProductReplication`, `wooProductReplication`, `vendureProductReplication` and `shopifyProductReplication`. Catalogue data is server-owned, so the POS never writes products. The old push handlers also turned every HTTP or network error into a fake conflict, which made RxDB silently revert local edits.

  This removes a public member. Nothing in TallyUI called it, but code that called `adapter.push` directly must stop doing so.

### Minor Changes

- [#54](https://github.com/TallyUI/tallyui/pull/54) [`50317c8`](https://github.com/TallyUI/tallyui/commit/50317c8520ebc04f2f6cdd47b9b9c6a0ed3efdd6) Thanks [@kilbot](https://github.com/kilbot)! - Connectors can sign a user in: `ConnectorAuth` gains an optional `signIn(baseUrl, { email, password }, init?)` that resolves to a `SignInResult` (`token`, optional ISO 8601 `expiresAt`) and rejects with a `SignInError` whose `code` is `invalid_credentials`, `unsupported` or `failed`. The app stores the token and passes it back to `getHeaders` as `token`.

  Vendure's auth gains a sign-in flow: it runs the Admin API `login` mutation and takes the token from the `vendure-auth-token` header (the server's `tokenMethod` must include `'bearer'`). Its fields are now `url`, `email`, `password` and an optional `channel_token`. `getHeaders` sends `credentials.api_key` as `vendure-api-key`, otherwise `credentials.token` as a Bearer token, plus `vendure-token` when `channel_token` is set. The old `auth_token` credential is still accepted as a deprecated alias for `token`.

  Medusa's `medusaAdminUserAuth` signs in through `POST /auth/user/emailpass` and reads `expiresAt` from the JWT's `exp`. `medusaSecretKeyAuth` has no sign-in.

- [#85](https://github.com/TallyUI/tallyui/pull/85) [`609ebd8`](https://github.com/TallyUI/tallyui/commit/609ebd82c27cabb9c6875f090736693e22331a09) Thanks [@kilbot](https://github.com/kilbot)! - Add the fingerprint reconcile (ADR-060 amendment 8): a neutral runner that compares a remote fingerprint per product against the local documents and re-delivers products whose fingerprint differs, through the collection's pull. `@tallyui/core` adds the `FingerprintReconcileAdapter` contract (`fetchPages`, a pure `fingerprint` and `enqueue`) and an optional `reconcile.prices` on `TallyConnector`. `@tallyui/database` adds `startFingerprintReconcile`, which runs no pass at start by default and otherwise mirrors the id reconcile: a complete, successful pass only, `state$` (`running`, `lastResult`, `lastError`), and `stop()`. `@tallyui/connector-medusa` adds `reconcile.prices`, a nightly base-price backstop (`MEDUSA_PRICE_RECONCILE_INTERVAL_MS`) for the variant feed (ADR-060 job D1): it fingerprints each product's base prices (variant id, currency and amount, sorted, price-list prices excluded) from `/admin/product-variants`. Nothing is written locally; corrections arrive only through the reconcile feed's pull.

- [#35](https://github.com/TallyUI/tallyui/pull/35) [`63f11fa`](https://github.com/TallyUI/tallyui/commit/63f11fa1823e55b83cb83b5b400006f3768ac32b) Thanks [@kilbot](https://github.com/kilbot)! - Add a Bearer credential type for Medusa admin users: `medusaAdminUserAuth` sends the JWT from emailpass sign-in as `Authorization: Bearer <jwt>`, and `medusaAdminUserConnector` is `medusaConnector` with that auth. The secret-key auth is now also exported as `medusaSecretKeyAuth`; `medusaConnector` is unchanged.

- [#92](https://github.com/TallyUI/tallyui/pull/92) [`945bb83`](https://github.com/TallyUI/tallyui/commit/945bb83ab34c64ec28a88980b59539b2fc679a17) Thanks [@kilbot](https://github.com/kilbot)! - Medusa prices as Medusa charges them (ADR-060 D2b). `SyncContext` gains an optional `pricingContext` (from `storeSettings()`), `ProductPrice` an optional `taxInclusive`, and `TallyConnector.reconcile` a `calculatedPrices` slot. With a pricing context, every Medusa product document build fills each variant's `calculated_price` from the store API (`null` when the sales channel or region does not sell it), and the traits price from it: sale lists as a sale against the original price, override lists as the base price, `null` as unsellable. `reconcile.calculatedPrices` re-delivers products whose calculated prices changed with no timestamp bump; run it every `MEDUSA_CALCULATED_PRICE_RECONCILE_INTERVAL_MS` (30 minutes) with `maxPages: 1000`. Without a pricing context, documents and prices are unchanged.

- [#63](https://github.com/TallyUI/tallyui/pull/63) [`d9fe1e3`](https://github.com/TallyUI/tallyui/commit/d9fe1e398b9bc790176b15c00caf8e73f0d5abdf) Thanks [@kilbot](https://github.com/kilbot)! - Fix the Medusa connector's incremental pull: Medusa 2.21 honours only the operator form `updated_at[$gte]`, and silently ignored the connector's `updated_at[gte]`, so every pass read the whole catalogue. Add the Medusa id reconcile (ADR-060), so a deleted product or a deleted variant (whose parent's `updated_at` does not change) now reaches the local copy through `replication.products` and `reconcile.ids`. `@tallyui/database` adds a mass-deletion brake to `startIdReconcile`: a pass that would tombstone more than `maxDeleteShare` (default 20%) of local products, and more than 10 of them, queues nothing and warns instead, unless `allowMassDelete` is set.

- [#102](https://github.com/TallyUI/tallyui/pull/102) [`7490a3f`](https://github.com/TallyUI/tallyui/commit/7490a3fbd3d0e4ef28efdb1f6205d33177ee6be2) Thanks [@kilbot](https://github.com/kilbot)! - A connector schema version bump now drops and resyncs its collection (ADR-060 amendment 9). `createTallyDatabase` adds RxDB's migration-schema plugin and gives each connector collection above version 0 a `v => null` strategy per earlier version, and `startReplication` appends `-v<version>` to the replication identifier above version 0, so the pull starts from no checkpoint. Version 0 collections keep their identifier and never resync. `stock_levels` and `pos_orders` are untouched.

  The Medusa products schema is now version 1 and declares `variants[].calculated_price` (object or `null`). **The first sync after upgrading resyncs the Medusa catalogue**: the stored products are dropped when the database opens and download again, once, on the first sync. A collection created with `medusaProductSchema` outside `createTallyDatabase` must use `connectorCollection(medusaProductSchema)` from `@tallyui/database`, which supplies the strategies and the migration plugin; otherwise RxDB throws COL12.

- [#89](https://github.com/TallyUI/tallyui/pull/89) [`4c2cf8f`](https://github.com/TallyUI/tallyui/commit/4c2cf8f6602c834000499392babc588587bbed1f) Thanks [@kilbot](https://github.com/kilbot)! - `medusaConnector.storeSettings` (TV4b) reads Medusa's admin API only: the resolved region's currency and price-preference tax inclusivity, the resolved country's tax region default rate (rounded to integer ppm once, at the connector's edge; 0 with no tax region or no default rate, matching what Medusa's system provider itself charges), and a `pricingContext` (`region_id`, `currency_code`, `publishable_key`) for pricing through the store API. Region, then country, then channel (the publishable key, excluding revoked ones): the first ambiguity reports every choice known at that point, as `StoreSettingsError('choice_required')`, so the app asks once; a store with no publishable key at all rejects with `StoreSettingsError('failed')`. The publishable key is a public credential and may sit in `pricingContext`, but never appears in an error message, `choices`, or console output.

- [#81](https://github.com/TallyUI/tallyui/pull/81) [`03cd385`](https://github.com/TallyUI/tallyui/commit/03cd38500e90b6ced24886c059b09d9dea92da6b) Thanks [@kilbot](https://github.com/kilbot)! - Medusa's `replication.products` now includes a variant feed, so price edits arrive incrementally. Medusa 2.21 bumps a variant's `updated_at` on a price-only edit but not its product's, so the product feed alone missed those changes. The variant feed pages changed variants and re-delivers their parent products. The first sync after upgrading re-delivers every product once.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`f90e59d`](https://github.com/TallyUI/tallyui/commit/f90e59d6ecf29dd23e16028c5e7f0d5ed1841f99) Thanks [@kilbot](https://github.com/kilbot)! - Add backend-neutral price and stock traits. `ProductTraits` gains `getPrices` (a price list of integer minor-unit `Money` entries, `base` or `sale`, per currency) and `getStock` (`in_stock | out_of_stock | backorder | unknown` plus an optional quantity). Core adds `resolvePrice`, `moneyFromMajor`, `moneyToMajor` and `minorUnitDigits`. Every connector maps its own shape into them; WooCommerce's `instock`/`outofstock`/`onbackorder` strings now stay inside the WooCommerce connector. The string-price and WooCommerce-style stock accessors remain and are deprecated.

- [#120](https://github.com/TallyUI/tallyui/pull/120) [`e0062ce`](https://github.com/TallyUI/tallyui/commit/e0062cecd0510d3330218b555f556e19bc90e764) Thanks [@kilbot](https://github.com/kilbot)! - A per-store `order.create` capability check replaces the global discount guard (ADR-062). `@tallyui/core` gains `ServerCapabilities`, `SignInResult.capabilities`, `SyncContext.capabilities`, `TallyConnector.capabilities?()` and `resolveCapabilities(fresh, stored)`. `@tallyui/connector-medusa` reads the store's supported `order.create` versions from `GET /tally/v1/info`: a 404 or a malformed response means an old plugin (version 1), a network failure or a 5xx is unknown and keeps the last known value, and a 401 throws. `medusaSignIn` returns the read capabilities, and both Medusa connectors expose `capabilities(context)` for a restored session. `finalizeOrder` in `@tallyui/pos` now rejects a discount only when the store's capability is below 2, so a store whose plugin has caught up finalizes a discounted order as `order.create` version 2.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`bc0a224`](https://github.com/TallyUI/tallyui/commit/bc0a224dac666df2e62b0e1b38eaf0e15a7ad0f4) Thanks [@kilbot](https://github.com/kilbot)! - Add `isSellable` and `getVariantCount` product traits to core and all four connectors.

- [#57](https://github.com/TallyUI/tallyui/pull/57) [`55ae68f`](https://github.com/TallyUI/tallyui/commit/55ae68fdc986aa655c09091eea93981904653ad9) Thanks [@kilbot](https://github.com/kilbot)! - `SignInErrorCode` splits the old `failed` in two: `failed` now means no response arrived (a network error), and the new `server_error` means a response arrived but was unusable (a bad status, a malformed body, or a missing token). `SignInError` gains an optional `status` from a third constructor argument. Callers that switch on `code` should handle `server_error`.

  Medusa's sign-in now treats `mfa_required: true` and `verification_required: true` the same as a `location` body: `unsupported`, and no token is ever returned from a body like that. A malformed response body, any other non-OK status and a missing or non-string token are now `server_error` with the HTTP status.

  Vendure's sign-in now treats `NATIVE_AUTH_STRATEGY_ERROR` as `unsupported`, since native email/password auth is disabled on the server. A malformed response body, a non-OK status, GraphQL errors, a missing `data.login` and any other `ErrorResult` are now `server_error` with the HTTP status.

- [#64](https://github.com/TallyUI/tallyui/pull/64) [`402ec36`](https://github.com/TallyUI/tallyui/commit/402ec3608a1cbbdf75c3abd007105753cc54b2f9) Thanks [@kilbot](https://github.com/kilbot)! - Both connectors now store a product's variants sorted by id, since neither Medusa nor Vendure guarantees variant order across requests: `@tallyui/core` adds `compareIds`, and the Medusa and Vendure product projections (`toDocument`, `toProductDocument`) sort `variants` with it before the document is stored. Traits that read `variants[0]` (`getPrices`, `getSku`, `getPrice`, `getStockQuantity`, `getBarcode` and others) now see a stable variant across runs.

  Already-stored documents take the new order the next time they are delivered. Vendure's variant feed re-delivers every product on its first pass anyway, so it heals immediately.

- [#53](https://github.com/TallyUI/tallyui/pull/53) [`e3b8686`](https://github.com/TallyUI/tallyui/commit/e3b86868f5db11fbdba5302b40a6bbd9ce0f91f6) Thanks [@kilbot](https://github.com/kilbot)! - Add a stock reconcile pass (ADR-060). `@tallyui/core` adds the `StockReconcileAdapter` contract (`fetchPages` and a pure `overlay`) and an optional `reconcile.stock` on `TallyConnector`. `@tallyui/database` adds the local-only `stock_levels` collection (`STOCK_LEVELS_COLLECTION`, `stockLevelsSchema`), which `createTallyDatabase` creates for connectors with `reconcile.stock`, and `startStockReconcile`, which re-reads stock every 5 minutes (and on demand through `reconcileStock()`) into that collection: it writes only changed rows, removes keys the backend no longer returns, writes nothing after a failed, truncated or stopped read, and never writes the replicated products. `@tallyui/pos` adds `stockOverlay$`, `withStockOverlay` and `getProductStock`, which read stock from the overlay where it has an entry and from the replicated product otherwise. The Vendure connector reconciles variant `stockLevels`, and the Medusa connector reconciles inventory item location levels, so stock changes that bump no product timestamp reach the POS.

- [#19](https://github.com/TallyUI/tallyui/pull/19) [`8df0569`](https://github.com/TallyUI/tallyui/commit/8df0569d849f6099ec260eeb06e5c230172e12b5) Thanks [@kilbot](https://github.com/kilbot)! - Adds variant traits. `VariantSummary` (`id`, `title`, `sku`, `barcode`, `prices`, `stock`) and the optional `ProductTraits.getVariants` describe every purchasable variant of a product, and `findVariantByCode` finds a variant by barcode or SKU for scanning. The Medusa connector implements `getVariants`; its product-level `getPrices` and `getStock` results are unchanged.

### Patch Changes

- [#48](https://github.com/TallyUI/tallyui/pull/48) [`6b1b0b7`](https://github.com/TallyUI/tallyui/commit/6b1b0b7275d0ae9f7485b399bdb088b3c4f798b7) Thanks [@kilbot](https://github.com/kilbot)! - Product replication no longer loses updates inside RxDB's replication loop: a pass ends on the list count, the next pass starts from a high-water mark read at the pass start, an unchanged mark ends the loop, and a pass restarts if rows vanish mid-pass.

- [#97](https://github.com/TallyUI/tallyui/pull/97) [`f8b0dac`](https://github.com/TallyUI/tallyui/commit/f8b0dacda6140d9c1e1d8445fd6ebd01e7577005) Thanks [@kilbot](https://github.com/kilbot)! - A fresh install downloads the catalogue once. A pull adapter can now declare `pull.seedCheckpoint`; on a fresh install (no stored checkpoint) `combinePullAdapters` reads every seed before any feed runs and starts that feed from it. The Medusa and Vendure variant feeds seed their cursor at the newest variant's `updated_at`, so their first pass no longer re-delivers every product the product feed has just delivered, and a variant edit made during the product feed's first pass still arrives. An install upgrading from a stored checkpoint is never seeded and keeps the variant feed's full healing pass.

- [#98](https://github.com/TallyUI/tallyui/pull/98) [`9cd78cd`](https://github.com/TallyUI/tallyui/commit/9cd78cd46bd357d557b1a11db01b9075bc144606) Thanks [@kilbot](https://github.com/kilbot)! - `medusaStoreSettings`'s `choice_required` channel choices are named after the publishable key's sales channel(s) (joined with ", " when there is more than one), not the key's own developer-facing title. A key with no sales channel, or only blank channel names, still falls back to its title.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`4e6261f`](https://github.com/TallyUI/tallyui/commit/4e6261fffcefafb678de2ce4c1dc0b19e371647e) Thanks [@kilbot](https://github.com/kilbot)! - Fix product replication skipping a page of products per batch: the checkpoint now keeps its `updated_at` filter fixed while paging and only advances it at the end of a pass.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`ffa9f19`](https://github.com/TallyUI/tallyui/commit/ffa9f19cdd287bb095f10e75d0efbafe9fd59bd0) Thanks [@kilbot](https://github.com/kilbot)! - Fix the Medusa connector against a real Medusa v2 (2.21) backend: send the secret API key over HTTP Basic auth (Medusa rejects it as a Bearer token), read prices as major units (v2 does not store cents), derive stock from inventory levels (the Admin API does not compute `inventory_quantity`), and pull products in `updated_at` order so the checkpoint is valid.

- [#111](https://github.com/TallyUI/tallyui/pull/111) [`35a3fba`](https://github.com/TallyUI/tallyui/commit/35a3fba00e09ca352106add79e5d94209fc5d6b9) Thanks [@kilbot](https://github.com/kilbot)! - A chosen country outside the region is reported as `choice_required` instead of silently using the region's only country.

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`60230f0`](https://github.com/TallyUI/tallyui/commit/60230f04711de7953caabaf80ca808e6d2f4009a) Thanks [@kilbot](https://github.com/kilbot)! - Make the Medusa product schema load under RxDB dev-mode (indexed `handle` and `status` are now required with a `maxLength`), keep pulled documents to the schema's fields so new Medusa API fields never fail validation, and page each replication pass in `id` order, since many products share an `updated_at`.

- [#88](https://github.com/TallyUI/tallyui/pull/88) [`5053527`](https://github.com/TallyUI/tallyui/commit/5053527066d9f9f49efff37ccf18ce2910518b89) Thanks [@kilbot](https://github.com/kilbot)! - no longer publishes test files

- [#94](https://github.com/TallyUI/tallyui/pull/94) [`373e438`](https://github.com/TallyUI/tallyui/commit/373e438372d59d7a1664bb871fe0a4df21ef17be) Thanks [@kilbot](https://github.com/kilbot)! - `resolvePrice` keeps a price's `taxInclusive` flag on `current` and `was`. Each order-builder line keeps its price's own tax mode (`LineItem.taxInclusive`, plus `priceTaxModeConverted` when it differs from the store's `pricesIncludeTax`), so a customer pays exactly the shelf price and an inclusive price in an exclusive store is no longer taxed twice. Orders whose prices carry no flag, or one that agrees with the store, total exactly as before. The receipt shows a converted line in the order's mode, by its share of the order's once-rounded tax, so the lines still add up.

  In priced mode, the Medusa traits' deprecated `getPrice` and `getRegularPrice` return the resolved calculated price instead of the admin prices, and `isSellable` is false when no variant yields a price (for example a `calculated_price` with null amounts).

- [#11](https://github.com/TallyUI/tallyui/pull/11) [`b1b6e30`](https://github.com/TallyUI/tallyui/commit/b1b6e300b3c10fbe45559da7f48c9719f1965f9d) Thanks [@kilbot](https://github.com/kilbot)! - Report product-level stock across all variants, showing the total quantity only when every variant has tracked, known stock.
  Draw the search magnifier with an attached, rounded handle and a larger ring.
- Updated dependencies [[`53af670`](https://github.com/TallyUI/tallyui/commit/53af670cfbc598d5fed275a7ecc5927752716a4b), [`50317c8`](https://github.com/TallyUI/tallyui/commit/50317c8520ebc04f2f6cdd47b9b9c6a0ed3efdd6), [`3e09957`](https://github.com/TallyUI/tallyui/commit/3e099573c771f130ffb6a5a3736527e908899257), [`a219ae0`](https://github.com/TallyUI/tallyui/commit/a219ae03588234d6e1a685a9924b52e115dcb7d1), [`4df9be4`](https://github.com/TallyUI/tallyui/commit/4df9be400debddb67859482c17f9e68dadbf46d1), [`9649259`](https://github.com/TallyUI/tallyui/commit/96492599bdb93fa573f588ae84585dc027289da8), [`609ebd8`](https://github.com/TallyUI/tallyui/commit/609ebd82c27cabb9c6875f090736693e22331a09), [`f8b0dac`](https://github.com/TallyUI/tallyui/commit/f8b0dacda6140d9c1e1d8445fd6ebd01e7577005), [`a0b7981`](https://github.com/TallyUI/tallyui/commit/a0b7981ca645ea9f64ae17eccbdf13a9599f332e), [`540044c`](https://github.com/TallyUI/tallyui/commit/540044c6768f54bd1c33cc6ff0d4ccc2094244a8), [`945bb83`](https://github.com/TallyUI/tallyui/commit/945bb83ab34c64ec28a88980b59539b2fc679a17), [`f90e59d`](https://github.com/TallyUI/tallyui/commit/f90e59d6ecf29dd23e16028c5e7f0d5ed1841f99), [`2a05ecb`](https://github.com/TallyUI/tallyui/commit/2a05ecbe89ce4b1ba1d8537546fdc181e5f2d55a), [`e0062ce`](https://github.com/TallyUI/tallyui/commit/e0062cecd0510d3330218b555f556e19bc90e764), [`f1af98c`](https://github.com/TallyUI/tallyui/commit/f1af98ce0161ded267e873ead952e8d7deafe471), [`373e438`](https://github.com/TallyUI/tallyui/commit/373e438372d59d7a1664bb871fe0a4df21ef17be), [`b1b6e30`](https://github.com/TallyUI/tallyui/commit/b1b6e300b3c10fbe45559da7f48c9719f1965f9d), [`125c85a`](https://github.com/TallyUI/tallyui/commit/125c85a2c517df2e31f86f041afdc990360c9766), [`24b0563`](https://github.com/TallyUI/tallyui/commit/24b056353b5dbce1ecd21ac237a635195e66e588), [`bc0a224`](https://github.com/TallyUI/tallyui/commit/bc0a224dac666df2e62b0e1b38eaf0e15a7ad0f4), [`55ae68f`](https://github.com/TallyUI/tallyui/commit/55ae68fdc986aa655c09091eea93981904653ad9), [`402ec36`](https://github.com/TallyUI/tallyui/commit/402ec3608a1cbbdf75c3abd007105753cc54b2f9), [`350967d`](https://github.com/TallyUI/tallyui/commit/350967db9352b3e581522d63a62c5a7643fe7ac5), [`e3b8686`](https://github.com/TallyUI/tallyui/commit/e3b86868f5db11fbdba5302b40a6bbd9ce0f91f6), [`ac2a24a`](https://github.com/TallyUI/tallyui/commit/ac2a24a147d1a759e7c5e28e73d0be90caa5e29b), [`8df0569`](https://github.com/TallyUI/tallyui/commit/8df0569d849f6099ec260eeb06e5c230172e12b5)]:
  - @tallyui/core@2.0.0

## 1.0.0

### Minor Changes

- [#4](https://github.com/TallyUI/tallyui/pull/4) [`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90) Thanks [@kilbot](https://github.com/kilbot)! - Initial npm release with build tooling

### Patch Changes

- Updated dependencies [[`4389cb4`](https://github.com/TallyUI/tallyui/commit/4389cb408d81c7857ede11f735b0666d69323c90)]:
  - @tallyui/core@0.2.0
