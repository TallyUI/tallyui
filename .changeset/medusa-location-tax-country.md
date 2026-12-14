---
'@tallyui/connector-medusa': minor
---

Medusa: with a `stockLocationId`, the till now taxes at the stock location's country and province, as Medusa taxes the POS order, instead of at the chosen country. The chosen region and country still set the currency and prices. `pricingContext.tax_country` names the country that taxed. `storeSettings` now fails with a clear error for a location without an address country, or in a country that no region with the till's currency covers, where the MedusaPOS plugin refuses the order (#2371).
