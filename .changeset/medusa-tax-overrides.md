---
"@tallyui/connector-medusa": minor
"@tallyui/core": patch
---

Medusa product and product-type tax overrides now reach the till.

- `storeSettings` adds an `override:<taxRateId>` key to `taxRatesPpm` for each override rate in the store country's tax region.
- Each `createMedusaConnector()` instance's `getTaxClass` picks the right key for a product. A product rule beats a type rule, and ties go to Medusa's list order.
- A host that restores cached settings calls the new `hydrateMedusaTaxOverrides(connector, settings)`. If the overrides cannot be indexed, `getTaxClass` throws instead of charging the default rate.
- The region's default rate stays the default even when it carries rules.
- Province tax regions and shipping-option overrides are not applied yet.
- The static `medusaProductTraits` export has no `getTaxClass`.
