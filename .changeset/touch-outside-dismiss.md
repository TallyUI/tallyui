---
'@tallyui/primitives': patch
---

On touch web, a scroll that starts outside an open Popover or Combobox no longer closes it (#2046). A touch outside now closes the layer on the click that follows, as WCPOS v2 (Radix DismissableLayer) does, so a swipe, which sends `pointercancel` and no click, leaves it open. Mouse and pen still close at pointerdown.
