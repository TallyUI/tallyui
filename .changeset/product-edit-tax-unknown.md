---
'@tallyui/components': patch
---

ProductEditSheet no longer crashes when the connector cannot resolve a product's tax class. The Medusa connector throws when its tax-override index is incomplete, and the Tax row now shows Unknown instead. Adding the product to a cart still fails loudly, so a wrong rate is never charged.
