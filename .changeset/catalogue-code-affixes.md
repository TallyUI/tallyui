---
'@tallyui/components': minor
---

`Catalogue` takes optional `codePrefix` and `codeSuffix` props, as WCPOS v2's Barcode Scanner Prefix and Suffix: Enter's barcode / SKU lookup (and `minCodeLength` and `onCodeMiss`) uses the text with them removed from its ends, while the search box keeps the typed text (#1946).
