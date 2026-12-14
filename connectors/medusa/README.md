# TallyUI Medusa connector

## Capabilities

- The admin-user connector can edit an order's existing billing or shipping address, one per save. The country cannot change, canceled orders cannot be edited, and status is read-only.

## Tax overrides

A Medusa tax rate with product or product-type rules is an override. It applies only to the products or types it names, for example a reduced rate for books.

**Settings.** `storeSettings` puts one `taxRatesPpm` key per override rate of the store country's own tax region, named `override:<taxRateId>`. Each connector instance's `getTaxClass` returns that key for a product the rate names. The rate's rules are read from `allTaxRates`.

**Precedence.** Medusa's order applies: a product rule beats a product-type rule. When two rates in the same tax region name the same product (or the same product type), the one with the lowest rate id wins, in the till as in Medusa. Medusa has no documented rule for this tie. Its tax module lists rates in its default order, rate id ascending, and keeps that order between equal priorities, so the till does the same. Medusa's generated ids grow with creation time, so the rate created first usually wins. A rate with no percentage counts as 0%.

**The default rate.** The region's default rate applies to every other line, even when it carries rules of its own.

**Building the index.** The index behind `getTaxClass` belongs to the instance. Until the host chooses settings, its own `storeSettings` builds it. Once the host calls `adoptStoreSettings(settings)` (`useStoreSettings` does this for each result it accepts) or `hydrateMedusaTaxOverrides`, only those two calls rebuild it, so a read the till drops never moves it.
- A host that restores cached settings without calling `storeSettings` must call `hydrateMedusaTaxOverrides(connector, settings)` before selling. It must keep `allTaxRates` in what it caches.
- The standalone `medusaStoreSettings` export builds no index. A host that calls it directly must pass its result to `hydrateMedusaTaxOverrides` as well.
- A host that never adopts or hydrates gets an index that follows the last `storeSettings` call that completed. If it rejects those settings afterwards, it must rebuild the index from the settings it keeps.

**Failure.** If settings carry override keys but `allTaxRates` cannot name every one of them, `getTaxClass` throws rather than tax those lines at the default rate. A rate deleted between the two reads `storeSettings` makes can cause this; the next refresh clears it. An instance that has never been given settings knows no overrides, and taxes every line at the default rate.

**Stock location country.** Medusa taxes a till order on the till's stock location address, which the MedusaPOS plugin sends as the order's shipping address. With `createMedusaConnector({ stockLocationId })`, `storeSettings` reads that address and taxes at its country, whatever country was chosen. The chosen region and country still set the currency and prices. `pricingContext.tax_country` names the country that taxed.
- Medusa does not check the country against the order's region; a country with no tax region is taxed at 0, as Medusa does.
- `storeSettings` refuses (`failed`) a location with no address country, and a location in a country that no region with the chosen region's currency covers. The plugin refuses both orders.

**Province tax regions.**
- Province mode applies when the location's province has its own tax region in the location's country. `taxRatesPpm` and `getTaxClass` then follow Medusa's ranking: province rules, then the province default, then country rules, then the country default.
- A province's default rate therefore beats a country override.
- A combinable province rate adds the country's best rate for the product. It is keyed `override:<provinceRateId>+<countryRateId>` and labelled "<province name> + <country name>".
- The province and the rate ids it needs travel in `pricingContext`, so `hydrateMedusaTaxOverrides` gives the same classes from cached settings.
- Without a location id, a province, or a matching province region, everything stays at country level. Without a location id, the country level is the chosen country.

**Limits.**
- When the location's country is covered by another region with the same currency, the plugin may file the order under that region, while the till prices from the chosen region.
- Shipping-option overrides are not applied: Medusa taxes a matching shipping line at the override rate, the till at the default.
- Override keys are not tax classes: they never appear in `taxClasses`, so a custom line cannot pick one.

## Errors

Requests with expired or rejected credentials reject with `ConnectorUnauthorizedError`, defined in `@tallyui/core` and re-exported by this connector. `error.status` is `401` (`code: 'unauthorized'`, sign in again) or `403` (`code: 'forbidden'`, signed in but not allowed: the pull retries on the store schedule; don't sign out).

Sign-in itself rejects with `SignInError`.
