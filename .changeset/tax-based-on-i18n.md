---
'@tallyui/components': patch
---

`TaxBasedOn` now reads its copy from the components catalogue, under 25 new `tax_based_on.*` keys:
- the trigger and popover accessible names and the Shop base value;
- the three steps' labels, titles and hints, the Change in Settings › Tax link and the None placeholder;
- the fallback notes and the rate reasons;
- the View all tax rates button.

The setting names reuse `tax_settings.option_*` and the address captions reuse `common.*`. The English text is unchanged. The default `countryName` still names countries in English.
