---
'@tallyui/components': patch
---

`TenderPane` lays its method tiles out two a row on a phone window (under 768 px wide or 480 px tall), as WCPOS v2's `TileGrid columns={phone ? 2 : 5}`, so Card terminal and other gateway names fit on one line. A wide window whose tile grid is too narrow for five still gets three (#2180). Hosts change nothing. Closes #2802.
