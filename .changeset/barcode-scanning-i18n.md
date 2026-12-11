---
'@tallyui/components': patch
---

`BarcodeScanningSettings` now reads its Scanning section, the scan test's verdicts, suggestions and notices, and the troubleshooting link from the components catalogue, under 18 new `barcode_scanning.*` keys. Apply reuses the existing `common.apply`. The English text is unchanged. The scanned code and numbers are inserted as they are.
