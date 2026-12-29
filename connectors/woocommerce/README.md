# TallyUI WooCommerce connector

## Requirements

- **WooCommerce 5.8 or later.** The product pull filters by modification date with `modified_after`, added in WooCommerce 5.8, and compares it in GMT with `dates_are_gmt`, added in 5.4.
- **The WCPOS Free plugin, 1.10.0 or later.** The connector reads through its `wcpos/v2` routes, which add each product's `uuid`. Set `SyncContext.baseUrl` to `<site>/wp-json/wcpos/v2`.

### Not supported: a site with several stores

WCPOS Pro can run several stores on one site. **Don't use this connector on such a site yet.** The till cannot say which store it is, so an order it sends names none ([#3339](https://github.com/TallyUI/tallyui/issues/3339)). For those orders, on WCPOS 2.0.11:

- WCPOS works out tax at the site's base address instead of the store's. Where the two have different rates, the order's total differs from what the till charged. Run on a local test site, with tax at 10 % at the site's address and 20 % at the store: a sale of 100.00 plus tax is saved as 110.00 instead of 120.00.
- The order is saved without a store, so it is in no store's reports. The report part is read from the plugin's code, not run.

The connector also takes its currency and tax settings from the first store the site lists. A site with one store is not affected.

## Authentication

`auth.getHeaders({ token })` sends the WCPOS access token as `Authorization: Bearer <token>`, together with the POS marker `X-WCPOS: 1`. Without a token it throws `WooMissingTokenError`. WooCommerce consumer keys are not supported.

It also sends `X-WCPOS-Protocol: 3`, which WCPOS 2.0.4 requires of POS requests (a lower value gets HTTP 426 `wcpos_update_required`), and `X-WCPOS-Client: tallyui/<connector version>` (lowercase `[a-z0-9._-]`, at most 32 characters), which WCPOS uses only for consent-gated telemetry.

## Product pull

On WCPOS 1.10.x, the product uuid comes from the `_woocommerce_pos_uuid` meta and the barcode from `global_unique_id`. Non-empty top-level `uuid` / `barcode` fields (WCPOS 2.0) win when present.

The pull works in passes:
- a small request finds the store's newest `date_modified_gmt`;
- the pass then pages every product modified since the last pass, by id with an offset;
- if a product leaves the window mid-pass (read from `X-WP-Total`), the pass restarts.

When nothing has changed, a poll costs one request. Products whose `status` is not `publish` reach the till as deletions.

Dates are sent as GMT digits **without** a timezone offset, together with `dates_are_gmt=true`. WordPress parses an offset-bearing date in the site's timezone before it compares it with the GMT column, so an explicit offset would shift the filter by the site's UTC offset.

## Reconciliation

The incremental pull can miss an edit: a `modified_after` that over-excludes (including a bound in the site's spring-forward hour), an edit in the same second as the last mark, a removal mid-pass on a store that hides `X-WP-Total`, a trashed product, or a stock change written without a modified-time bump. `reconcile.catalogue` is the daily safety net for all of them. Run it with `@tallyui/database`'s `startCatalogueReconcile`, beside the product replication, on the same collection.
- It reads `wcpos/v2/status` once per pass, then lists every published product (`status=publish`, `_fields=id,uuid,date_modified_gmt,stock_quantity,stock_status`, 100 per page) with no date filter. A failed status read only means no capability is known; a rejected token (401, 403) or a till that needs updating (426) stops the pass.
- A product whose `(date_modified_gmt, stock_quantity, stock_status)` differs from the till's copy, or that the till lacks, is refetched by id through the product pull (`replication.products` combines the product feed with a reconcile feed). Nothing is written locally. A variable product read this way gets its variations from `/variations`, as in the pull; when that request fails, the product waits for the next try. A variable product that an earlier version left without its variations is read again once.
- A product the till holds but the listing omits is removed only when a by-id re-read (`include=`, `status=any`) finds it gone, trashed or unpublished, and within the runner's mass-delete brake.
- A product hidden from the POS after it synced (WCPOS "online only" visibility, with POS-only products turned on) is removed from the till by the pass; hiding many at once is held by the mass-delete brake.
- An existing install keeps its pull checkpoint: the combined pull reads it under `legacyKey: 'products'`.
- When `wcpos/v2/status` lists `products_id_fast_path` in `capabilities`, the whole catalogue is listed in one request (`per_page=-1` with `_fields=id,date_modified_gmt,stock_quantity,stock_status`) instead of pages of 100; a store that refuses it (a 400) is listed page by page in the same pass.
- Both listings key on the numeric product id, never the till-local uuid; the adapter's `matchKey` is how the runner finds the till's copy.

## Capabilities

`readWooCapabilities` (the connector's `capabilities`) runs when the till signs in or restores a session. The app keeps the result with the session.
- **`GET wcpos/v2/stores`** gives the tax rounding (`tax_round_at_subtotal`). A failed or malformed read returns `undefined`: nothing new is known, and the stored capabilities stay.
- **`GET wcpos/v2/status`.** The strings in its `capabilities` decide three fields:
  - `order_create_v5` makes `orderCreate` 8 when the coupons gate passes, else 5; with a `capabilities` list that lacks it, `orderCreate` is 3. Only the TallyUI fork of the plugin advertises it. When `/status` answers with no `capabilities` list at all (stock WCPOS 1.10.x), the `/site` version decides instead: a plain `1.10.N` with N ≥ 20 gives 7 (never 8: no tax address), anything else gives 3. A plain `2.0.N` with N ≥ 4 whose `capabilities` list lacks `order_create_v5` (or that has no list) gets 6 (never 7 or 8: no note or tax address proven). A failed `/status` read gives 3.
  - `order_payments_list` sets `multiplePayments` on a plugin before 2.0 that advertises it; no released one does. A WCPOS 2.0 store, by its `/site` version, takes several payments through its ledger, one record each, unless its `price_num_decimals` is lower than its currency's decimals: that store rounds every payment, so `multiplePayments` is false there.
  - `order_create_v5` also sets `cashRounding` (ADR-094): only the fork was shown to take a tax-none signed `Rounding` fee line, with tax off and on, exclusive and inclusive. Stock stores and a failed `/status` leave the key out.
- **`GET wcpos/v2/site`.** Its `wcpos_version` decides `coupons` (ADR-077, ruling R3). It is true only for woocommerce-pos 1.9.0 or later; a 1.9.0 pre-release does not count. Any failed or unclear read gives false, and the till then refuses to apply a coupon. On a store with no `capabilities` list it also decides `orderCreate` (above).
- **`register`** is 5 when the store's own `register_sessions` is on, and left out otherwise. **`registerTakeOver`** is then `false`: the sessions route takes no `supersedes`, so an opening the store refused can't take the register over. Also give the register outbox `closureWaitsForSales`: WCPOS works out a closing report from the orders it holds when the report arrives, so the report should come after its sales (ADR-108).
- **A register's `counters`** (last closure number, running sales and refunds totals) come from `GET registers`. They are left out unless all three can be read as amounts of zero or more. After a closing report that WCPOS stored under another number, or refused for its number, the connector reads `GET registers/<id>` for them. If that read fails, a stored report stays stored, without counters. A refused report waits and is sent again when the store can't be reached or fails, and stays refused when the store answers 400 or 404, or gives no counters that can be read. `GET registers` totals are read in the first store's currency.
- **`lineTax`** is always `{ none: true, classes: true }`.
- **Unauthorised reads.** A 401 or 403 from `/stores` or `/status` throws `ConnectorUnauthorizedError`. A 401 or 403 from `/site` only closes the coupon gate.
- **`products_id_fast_path`** is read by the reconcile pass, not here (see Reconciliation).

## Time zone and site versions

- **`storeSettings`** sets `timezone` from the store's own `timezone` in `GET wcpos/v2/stores`. Only when that is empty or unusable does it read `GET wcpos/v2/site` and take `timezone_string`, then `gmt_offset`. Without a usable zone the field is left out, and a failed `/site` read never fails the settings.
- **`readWooSiteInfo(context)`** reads `GET wcpos/v2/site` and returns the versions the store runs (`wordpress`, `woocommerce`, `wcpos`, `wcposPro`) and the site's `timezone`, each only when the site sends a usable one. It returns `undefined` when the site cannot be read, and never throws.

## Order list

- **`orderSorts`** has every core sort key in both directions. `listOrders` sends `number` as `orderby=id`, `customer` as `orderby=customer_id` and `paymentMethod` as `orderby=payment_method`, so a store with custom order numbers sorts by the order's id, and customers sort by id, not by name. Without a sort the newest orders come first.
- **`modifiedAt`, `completedAt` and `customerNote`** come from `date_modified_gmt`, `date_completed_gmt` and `customer_note`. Each is left out when the store sends none. The note is kept as the store holds it.

## Order push on WCPOS 2.0

On a 2.0.x store (`ledgerPayments`, or `/site` `wcpos_version` 2 or later, read once per transport) the sale is pushed `pending` with no money keys, then paid with one `POST orders/<id>/payments` per payment (`pos_cash` with `tendered`, or `pos_card`), each sent with the revision the last answer gave; a free sale is closed with `POST orders/<id>/close`. The sale counts as applied only after the last of those calls succeeds. A retry replays the push by its mutation id and each payment by its id. A money call the store refuses is rejected with a message naming the order it created, since that order now exists unpaid. On 1.10.x and the fork, the push body is unchanged.

## Cash rounding

Each `cashRoundings` entry on a sale is sent as a fee line `{ name: 'Rounding', total: <signed amount>, tax_status: 'none', tax_class: '' }`, after the sale's own fees. The transport reads the store to check cash-rounding support. Without it, or on a WCPOS 2.0 store, a sale carrying `cashRoundings` is refused as `invalid_payload` with `cash_rounding_unsupported`, and no order is pushed: the field is never dropped. The transport also reads the store to check support for coupons and split tender.

A tax-exempt sale sends `{ key: 'is_vat_exempt', value: 'yes' }` in `meta_data` immediately after the order UUID. Inclusive and coupon-bearing exempt sales are refused without a request as `tax_exempt_inclusive` and `tax_exempt_coupons`, respectively. For an eligible sale, the transport reads `/status` and `/site` and uses the same gate that declares `taxExempt`; there is no app option to wire. The gate requires stock WCPOS without `order_create_v5`, exclusive prices, and a plain `1.10.N` (N ≥ 20) or `2.0.N` (N ≥ 5). A closed gate refuses the sale as `tax_exempt_unsupported`. A failed read retries the batch (after sign-in if unauthorized); it never refuses the sale. A total that differs from the till’s by even one minor unit rejects the ledger sale with `total_mismatch` before payment; on 1.10 the sale is applied with a `total_mismatch` warning.

## Order pay

`orderPay.read(context, orderId)` reads a fresh order online and returns the WCPOS 2.0.7+ order-pay page, total and web gateways when the page can take the whole payment.
It can refuse with `unsupported`, `not_found`, `paid`, `not_payable`, `nothing_due`, `not_pos_order`, `ledger_unreadable`, `payment_in_motion`, `till_payment`, `no_link`, `insecure_link`, `foreign_link` or `no_methods`.
The link's secret order key stays inside `page`. Use `page.withToken(token)` only for the host's frame.
`capabilities` reports `orderPay: true` from WCPOS 2.0.7. Nothing in the till uses it yet.

## Customers

On WCPOS 1.10.x, `searchCustomers` uses `GET wcpos/v2/customers` with `role=customer`.
`getCustomer` uses the same route with `include=<id>&per_page=1&role=all`; there is no per-id route.
`createCustomer` uses `POST wcpos/v2/push/customers`. Create is idempotent per call through the WCPOS mutation id;
a repeat call after a lost answer uses new ids and gives `invalid` (email exists). There is no automatic retry.
It sends the billing and shipping address and the tax ids too, only the ones that are filled in. WooCommerce has no email on a
shipping address, so a create or edit with one is refused as `invalid` before any request.
A customer read from the store carries `username`, `role`, `createdAt`, `modifiedAt` and `taxIds` when the store sends them. A tax id
has its type, number, country and label; whether the store verified it is not read. `updateCustomer` replaces the whole list: an app
that sends `taxIds` for a customer that already has some in the store deletes the ones it does not send.
The plugin copies a customer's tax ids to a new order itself, with label and verification, so the connector says
`customerTaxIdsCopied` and the till sends tax ids only when the cashier set or removed them on the sale (ADR-109).
`emailReceipt` uses `POST wcpos/v2/orders/<id>/email`, optionally saving the email to billing.
It is not idempotent: each call sends a mail, so don't auto-retry. The cashier needs `access_woocommerce_pos`.

`settleRefusedOrder.cancel` sends a read push to `POST wcpos/v2/push/orders` (`baseRevision: 'none'`, empty payload),
whose 409 answer carries the order as the store has it. Only when that record shows no money (every `_wcpos_payments` row
`failed` or `voided`, no paid date) and status `pending` or `pos-open` does it push `status: 'cancelled'` with that answer's
revision; it resends once after a conflict. It refuses (`order_mismatch`, `ledger_unreadable`) when the record is another
order's or its ledger can't be read: the store itself would cancel a part-paid order.

`orderEdit` (WCPOS 2.0.4+) reads an order through `GET wcpos/v2/orders?include=<id>` and writes one field per call with an
`update` push to `POST wcpos/v2/push/orders`, keyed by the order's `_woocommerce_pos_uuid` and `_rxdb_revision`. A stale
revision is retried once, only when the same decision on the store's current record still says write. Status moves
only between Pending payment, On hold and Cancelled. Cancelled is offered only when every POS payment ledger row is failed
or voided, the order has no paid date, no transaction id and no refunds. Pending payment is unavailable ("Reopen the sale
on the till") on an order whose POS sale was completed. When Cancelled is unavailable, an unreadable ledger gives
"Can't check payments", a pending or authorized row gives "Payment in progress. Finish or cancel it first.", and other
evidence of money gives "Refund the payment first".
Each read asks `GET wcpos/v2/site` for the plugin's version. When `/site` does not answer, answers with an error or sends no
JSON, the read throws; the store is called too old only when it answered with a version below 2.0.4 or with none.

`productEdit` (WCPOS 2.0.4+) reads a simple product, variable parent or variation through `GET wcpos/v2/products` or
`GET wcpos/v2/variations` and writes one field per call with an `update` push to `POST wcpos/v2/push/products` or
`push/variations`, keyed by `_woocommerce_pos_uuid` and `_rxdb_revision`. All three support `manageStock` (`manage_stock`).
Turning tracking off clears the count. A variation can inherit its parent's stock, in which case the parent holds the count.
WCPOS 2.0.8+ offers `stockOnHand` (`stock_quantity`) on records that manage their own stock. It applies the change as a
difference, preserving intervening sales, so the returned count may differ from the one sent. Simple products and variations
also offer `basePrice` (`regular_price`) and `salePrice` (`sale_price`, cleared with `null`) with the store's currency and tax
setting. The connector refuses edits that would leave the sale price at or above the regular price because WooCommerce
would silently drop the sale price. It retries a stale revision once if the current record passes the same checks. A scheduled sale
price and a price finer than the currency's minor unit are not offered, and neither is the regular price beside a stored
sale price it cannot read. If the store's answer shows another price than the one sent, or a regular price edit's answer
shows a different sale price in whole minor units, `update` throws `ProductEditPricesChangedError` (the write landed)
instead of reporting the edit as saved.

## Errors

- `ConnectorUnauthorizedError`, from `@tallyui/core` and re-exported here: the store refused the request (401: the token is missing, expired or revoked; 403: signed in but not allowed), or `WooMissingTokenError` (a subclass) was thrown for a missing token. `error.status` is `401` (`code: 'unauthorized'`, sign in again) or `403` (`code: 'forbidden'`, signed in but not allowed: the pull retries on the store schedule; don't sign out).
- `WooTokenRefusedError` (`code: 'store_misconfigured'`, `fixedBy: 'store'`, `fix`, and the store's own `storeCode`): the store answered a `jwt_auth_*` 403, the JWT Authentication plugin refusing the till's token. WCPOS 1.10.0–1.10.7 sent it for a valid token (wcpos#1863), and later versions can still send it when the token resolves to another user, so the error names no version. The store owner checks the JWT Authentication plugin's settings, or the till is paired again; the pull retries on the store schedule and the till stays signed in.
- `WooDateFilterError` (`code: 'unsupported_store'`): the store returned a product outside the requested date window, so it does not honour `modified_after` (WooCommerce before 5.8, or a proxy that drops the parameter). An app should show its own words for the `code`; the message, `This store needs WooCommerce 5.8 or later to sync products.`, is a plain fallback. The diagnostics are in `productId`, `bound` (the `modified_after` sent) and `received`. Today the pull retries a failed request every 5 s (RxDB's `retryTime`), one mark request each time. Stopping on errors that cannot recover is shared replication work.
- `WooTillUpdateRequiredError` (`code: 'till_update_required'`, `fixedBy: 'till'`): the store answered 426, normally WCPOS's protocol gate (`serverCode: 'wcpos_update_required'`), so this till must be updated; the pull holds until `resume()`.
- `WooMissingUuidError`: a product came back without a `uuid`, so the store is not running the WCPOS Free plugin 1.10.0 or later, or the connector is not reaching it through `wcpos/v2`.
