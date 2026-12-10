---
'@tallyui/pos': minor
---

Star printers now print receipts in their own language. A profile can set `language` to `'star-prnt'` or `'star-line'`. `createEscPosTransport` then encodes the receipt in that language; until now it refused the job. `encodeEscPos`, `renderEscpos` and `encodeThermalTemplate` take the same `language` option. A job that carries its own `bytes` is still written exactly as given, so the app has to encode it in the profile's language. The new `starPrnt` and `starLine` builders and `printerCommands(language, page)` sit next to `escpos`, and the `PrinterLanguage` type names the three languages. `canOpenDrawer` still refuses a Star profile.
