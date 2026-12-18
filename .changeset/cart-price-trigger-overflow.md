---
'@tallyui/components': patch
---

The cart line's price trigger stays inside its Price cell as WCPOS v2's: it fills the cell with a 4 px bleed and a long price ellipsizes on one line instead of spilling into the item name. The plain-text quantity is capped at 44 px only outside the picker, and the compact quantity panel draws its cells' focus ring inset so an edge cell's ring is not clipped.
