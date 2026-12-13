---
'@tallyui/connector-medusa': minor
---

`createMedusaConnector` and `createMedusaAdminUserConnector` take an optional `stockLocationId`, the till's Medusa stock location. With it, a variant's stock counts only that location's levels, so a shop till no longer shows warehouse stock as sellable. Without it (or with an empty string), stock still sums every location. Product replication and the stock reconcile now read each level's `location_id`; products stored before the upgrade pick it up from the stock reconcile's next pass or their next replication, so a host without the stock reconcile should resync products.
