---
'@tallyui/connector-vendure': minor
---

Use the new `customFields` option to select product and variant fields by name. Their values are stored on `doc.customFields` and `doc.variants[i].customFields`, respectively. The product schema moves to v4, so products resync once on upgrade. Without field lists, the queries are unchanged.
