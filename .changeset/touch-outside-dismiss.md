---
'@tallyui/primitives': patch
---

On touch web, a scroll that starts outside an open Popover or Combobox no longer closes it (#2046). A touch outside now closes the layer on the click that follows, as WCPOS v2 (Radix DismissableLayer) does, so a swipe, which sends `pointercancel` and no click, leaves it open. Mouse and pen still close at pointerdown. For touch, `PopoverContent`'s `onPointerDownOutside` and `onInteractOutside` now fire at that click, not at the pointerdown. Their `preventDefault()` still keeps the popover open, but it no longer cancels the touch's own pointerdown.
