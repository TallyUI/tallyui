---
'@tallyui/pos': minor
---

Thermal templates: a `<col fit="content">` is as wide as its text plus one space and is never wrapped, so the default 58 and 80 mm templates no longer split a wide amount ("EUR 12,345.6" then "7") and give the label every column but the amount and one space, as `encodeEscPos` does; an amount too wide for the paper prints on its own line under the label. `receiptTemplateData` gains `escposCodePage`: set it to the code page you print on and an amount whose currency symbol that page lacks prints with its ISO code ("43,54 PLN", not "43,54 z?"). No amount changes. Hosts that print with `encodeThermalTemplate` should pass `escposCodePage`.
