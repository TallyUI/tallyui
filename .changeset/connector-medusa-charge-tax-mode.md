---
'@tallyui/connector-medusa': minor
---

`readCapabilities` maps the MedusaPOS plugin's `/info` `chargeTaxMode: true` (contract 15) to `ServerCapabilities.chargeTaxMode`, so a Medusa till sends a fee's and a shipping charge's own `amountIncludesTax`; any other value is ignored with a warning (#1591).
