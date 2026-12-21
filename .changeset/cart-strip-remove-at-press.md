---
'@tallyui/components': minor
---

`CartLineStrip` now calls `onRemove` when you press Remove or release a drag past the remove point, before the slide. Checkout during the slide no longer charges for the removed item, and adding the same product during the slide no longer loses the added unit.

If the host refuses the removal, the strip closes without sliding the row away. Hosts that relied on `onRemove` running after the slide should account for it now running first.

The slide now shows only where the row stays mounted after the removal: in `Cart`, and in `CartPanel` with `pulseKey`. A host with its own list that drops the row in `onRemove` sees the row go at once, without the slide.
