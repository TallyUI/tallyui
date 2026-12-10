---
'@tallyui/components': patch
---

ResizableSplit and CartLineStrip build their drag responder once, so the handlers always read the latest width and limits. On the web, dragging the ResizableSplit handle across pane text no longer selects that text. A host `style` can no longer override ResizableSplit's `direction`.
