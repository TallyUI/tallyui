---
'@tallyui/connector-medusa': minor
---

New `medusaTaxClassLabels(settings)`, a display-only list of the store's override tax classes, each `{ id: 'override:<rateId>', label }` with the rate's name (or its percent when the name is blank).

- **Use it for** `ProductEditSheet`'s `taxClasses`. The Tax row then names a Medusa override rate instead of showing the raw `override:` key.
- **Never pass it to** `Cart` or `ChargeForm` `taxClasses`. Their tax chips would then offer override classes for custom lines.
