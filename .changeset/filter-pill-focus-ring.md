---
'@tallyui/components': patch
---

Filter pills (ProductFilterBar and OrderFilterBar) now draw their web focus ring on the rounded pill, inset, while the pill's trigger has focus. Before, the trigger drew its own square ring, and the bar's horizontal scroll clipped it to two bars, one on each side. A selected pill's Remove button keeps its own focus outline and no longer rings the pill, and the date pill no longer shows a square browser outline inside the ring.
