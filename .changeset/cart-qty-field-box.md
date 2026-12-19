---
'@tallyui/components': patch
---

The cart line's quantity now rests in WCPOS v2's field box: a 1 px border, the card fill, an 8 px radius, and 44 px high, with the number semibold at body size, dropping to `text-xs` past five characters. The Qty column stays 48 px wide, so the item name keeps its width. The cell's padding becomes `pl-1 pr-0`, which leaves the box its 44 px and keeps it centred under the Qty head. The price trigger is unchanged: it stays borderless.
