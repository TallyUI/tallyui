---
'@tallyui/components': patch
---

SalesFiltersBar lays out in WCPOS v2's ScopeRow regions: the period, the choices in a wrapping middle, and `actions` at the top right. On a window under 768 wide, `actions` stay on the period's line and the choices go below, instead of falling to the end of the last wrapped line. New testids `<prefix>-filters-chips` and `<prefix>-filters-top` (the period's row). Crossing 768 wide keeps the period and choices mounted; `actions` remount (#2161).
