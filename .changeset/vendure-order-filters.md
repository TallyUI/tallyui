---
'@tallyui/connector-vendure': minor
---

`listOrders` now filters order history on the server. `createVendureConnector` declares `orderFilters`: `status` (sent as `state`), `customerId` (through `customer(id) { orders }`) and `dateRange` (on `orderPlacedAt`, with `after` inclusive), plus `cashierId` and `registerId` (the vendurepos plugin's `tallyCashierRef` and `tallyRegisterId`) unless `tallyFields: false`. An empty `status`, `customerId`, `cashierId` or `registerId` resolves an empty page without a request. `paymentMethod`, `storeId`, `createdVia` and `modifiedAfter` are still refused, because Vendure's order list cannot filter on them. A search within one customer's orders now matches only the order code, because Vendure's customer orders route has no customer-name filter field. New exports: `VENDURE_ORDER_FILTERS` and `vendureOrderFilters(tallyFields)`.

`dateRange` needs the Vendure server process (`TZ=UTC`) and its database session in UTC. `orderPlacedAt` is a timestamp without time zone, so on a server off UTC the window shifts by the offset, and the hours at one end are silently missed (#2987).
