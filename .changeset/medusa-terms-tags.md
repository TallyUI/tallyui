---
'@tallyui/connector-medusa': minor
---

The Medusa product traits add `getTerms`. It returns each product tag as a term in a Tag group, in the product's order, using the tag's value as its name. With `showFilterBar` and `termPills`, Catalogue now shows a Tag pill for Medusa stores (#1238). Tags without a value are left out. Collections are not terms yet.
