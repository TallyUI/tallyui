---
'@tallyui/connector-medusa': minor
---

Medusa: with a `stockLocationId`, the till now taxes at the stock location's country and province, as Medusa taxes the POS order, instead of at the chosen country. The chosen region and country still set the currency and prices. `pricingContext.tax_country` names the country that taxed (#2371).

**A till can now stop at store settings.** A till whose stock location has no address country now stops at settings with "the till's stock location has no address with a country; set it in Medusa". A till whose location is in a country that no region with the till's currency covers stops with "the till's stock location is in XX, which no EUR region covers; Medusa refuses POS orders there" (with its own country and currency). The MedusaPOS plugin creates no order at such a location, so these tills could not complete a sale before either. Fix the location's address or regions in Medusa Admin, then retry.
