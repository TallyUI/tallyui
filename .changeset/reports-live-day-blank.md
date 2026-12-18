---
'@tallyui/components': patch
---

The Reports hero takes optional `timezone` and `now` props, and `SalesRoom` forwards its own. On today's hourly chart, the hours after now get no bar in either chart mode, as in v2; the comparison day's bars stay. The comparison list closes on Escape only while focus is in the pill or its list. The chart-mode toggle is a single Tab stop, and the arrow keys, Home and End move between its options.
