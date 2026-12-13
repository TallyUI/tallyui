---
"@tallyui/connector-medusa": minor
---

Medusa province tax regions now apply at the till's stock location.

- `createMedusaConnector({ stockLocationId })` reads that location's address. Medusa taxes a till order on that address.
- When the address province has its own tax region in the store country, `taxRatesPpm` and `getTaxClass` follow Medusa's ranking. Province rules come first, then the province default, then country rules, then the country default.
- A combinable province rate adds the country's best rate for the product. The key for that case is `override:<provinceRateId>+<countryRateId>`, and its label reads "<province name> + <country name>".
- Settings are the same as before in four cases: no stock location id, no province on the address, no matching province region, or a location in another country.
- The province, the default rate ids and the combinable rate ids travel in `pricingContext`, so `hydrateMedusaTaxOverrides` restores the same classes from cached settings.
