# TallyUI Medusa connector

## Capabilities

- The admin-user connector can edit an order's existing billing or shipping address, one per save. The country cannot change, canceled orders cannot be edited, and status is read-only.

## Tax overrides

A Medusa tax rate with product or product-type rules is an override. It applies only to the products or types it names, for example a reduced rate for books.

**Settings.** `storeSettings` puts one `taxRatesPpm` key per override rate of the store country's own tax region, named `override:<taxRateId>`. Each connector instance's `getTaxClass` returns that key for a product the rate names. The rate's rules are read from `allTaxRates`.

**Precedence.** Medusa's order applies: a product rule beats a product-type rule. When two rates name the same product, the one Medusa lists first wins. That is usually the order the rates were created in, but Medusa does not guarantee it. A rate with no percentage counts as 0%.

**The default rate.** The region's default rate applies to every other line, even when it carries rules of its own.

**Building the index.** The index behind `getTaxClass` belongs to the instance. Its own `storeSettings` builds it.
- A host that restores cached settings without calling `storeSettings` must call `hydrateMedusaTaxOverrides(connector, settings)` before selling. It must keep `allTaxRates` in what it caches.
- The standalone `medusaStoreSettings` export builds no index. A host that calls it directly must pass its result to `hydrateMedusaTaxOverrides` as well.
- The index follows the last `storeSettings` call that completed. If the host rejects those settings afterwards, rebuild the index from the settings it keeps.

**Failure.** If settings carry override keys but `allTaxRates` cannot name every one of them, `getTaxClass` throws rather than tax those lines at the default rate. A rate deleted between the two reads `storeSettings` makes can cause this; the next refresh clears it. An instance that has never been given settings knows no overrides, and taxes every line at the default rate.

**Limits.**
- Province tax regions are not applied yet. Medusa ranks a province's default rate above a country override, so a store with province regions can still differ from Medusa.
- Shipping-option overrides are not applied: Medusa taxes a matching shipping line at the override rate, the till at the default.
- Override keys are not tax classes: they never appear in `taxClasses`, so a custom line cannot pick one.

## Errors

Requests with expired or rejected credentials reject with `ConnectorUnauthorizedError`, defined in `@tallyui/core` and re-exported by this connector. `error.status` is `401` (`code: 'unauthorized'`, sign in again) or `403` (`code: 'forbidden'`, signed in but not allowed: the pull retries on the store schedule; don't sign out).

Sign-in itself rejects with `SignInError`.
