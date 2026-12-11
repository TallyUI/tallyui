---
'@tallyui/components': patch
---

`MovementSheet` now reads the rest of its words from the components catalogue (`movement_sheet.*`, plus the shared `register.paid_in`, `paid_out` and `no_sale` titles): the title, the default reason chips, "Other…", the reason field, the four validation lines, and Record / Recording…. A host's `I18nProvider` translates them. A default reason chip records the label it shows, as a typed reason does, so a French till records "Fournisseur". Reasons passed in the `reasons` prop stay exactly as the host passes them. The English is unchanged, and the record-failure message (`errorText`) stays English for now.
