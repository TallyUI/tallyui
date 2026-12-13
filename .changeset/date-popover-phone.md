---
'@tallyui/components': patch
---

The Reports period menu (`DateRangeMenu`) and the Orders date pill now fit on short phones.

- **Height:** at every width, each popover is capped at 92% of the window height. The presets and calendar scroll, and Done stays pinned.
- **Presets below 768px:** one horizontally scrolling row of chips above the calendar, replacing the stacked list. The Reports menu drops its "Date Range" heading there.
- **From 768px up:** the presets stay in a column beside the calendar.
