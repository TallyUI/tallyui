---
"@tallyui/components": patch
---

`SalesHero`, `SalesFiltersBar` and `DateRangeMenu` read their words from the catalogue:
- `hero.*`: the companions, the comparison lines (`vs last {weekday}`) and the "No comparison" label;
- `filters_bar.*`: Everyone and All registers;
- `date_range.*`: the presets, Custom range, the heading and the hint;
- `common.done` for the period menu's Done button.

The English is unchanged. Day, month and weekday names are still formatted in `en-GB`; following the app's locale is a later change.
