---
'@tallyui/components': minor
---

ConnectorStatus: the status labels, the Last sync line and the default unsold-products line now come from the components catalogue (9 new `connector_status.*` keys, the unsold line plural-aware), so a locale can translate them. The English is unchanged, and a given `formatUnsold` still wins.
