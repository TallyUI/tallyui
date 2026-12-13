---
'@tallyui/components': patch
---

The Reports period menu (`DateRangeMenu`) and the Orders date pill now fit on short phones.

- **Height:** each popover is capped at 92% of the window. The presets and calendar scroll, and Done stays pinned.
- **Presets below 768px:** one horizontally scrolling row of chips above the calendar, replacing the stacked list. The Reports menu drops its "Date Range" heading there.
- **`DatePresetList`:** takes `layout="row"` for the chip row.
- **Tablet and desktop:** unchanged.
