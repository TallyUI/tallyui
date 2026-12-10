---
'@tallyui/components': minor
---

`Catalogue` takes a new `tileLayout` prop, `'card' | 'poster'`, default `'card'`. With `'poster'`, each grid product tile is drawn as v2's poster tile:
- a square picture as wide as the tile; a product with no image shows its initial on a tinted square, so every tile in a row is the same height;
- the words the `tileFields` prop picks, over the picture's foot;
- the price, bold in the foreground colour.

The loading skeleton draws square tiles to match. The drill's variant tiles, the table view and the default card are unchanged.
