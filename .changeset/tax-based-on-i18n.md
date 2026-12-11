---
'@tallyui/components': patch
---

`TaxBasedOn` now reads its copy from the components catalogue: the trigger and popover names, the three steps' labels, titles and hints, the fallback notes, the rate reasons and the View all tax rates button, under 25 new `tax_based_on.*` keys. The setting names reuse `tax_settings.option_*` and the address captions reuse `common.*`. The English text is unchanged. The default `countryName` still names countries in English.
