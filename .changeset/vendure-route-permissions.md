---
'@tallyui/connector-vendure': patch
---

A signed-in 403 from a Vendure POS plugin route now names every permission the route accepts, instead of saying only that `CreateOrder` is missing. For the capability read that is `TallyPosSell, CreateOrder`. For product edit it is `TallyPosSell, CreateOrder, UpdateCatalog, UpdateProduct` (#2085).
