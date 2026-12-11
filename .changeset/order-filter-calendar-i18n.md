---
"@tallyui/components": patch
---

`OrderFilterBar` and `Calendar` read their words from the catalogue:
- the filter pills' names, the search placeholders, the empty payment menu, the store menu's group labels, the Today, Yesterday and Date range pill labels, Done and Clear all (`order_filter_bar.*`, reusing `common.done` and `common.search_customers`);
- the calendar's Previous month and Next month arrow names (`calendar.*`).

The English is unchanged. Date text still formats in en-GB.
