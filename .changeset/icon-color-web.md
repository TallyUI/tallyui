---
'@tallyui/components': patch
---

On web, an icon with no `color` now draws in its TextClassContext's or its own text class, else `text-foreground`, as on native, instead of the browser's default black. NavButton and the Cart's empty icon now pass their colour to the slot icon through the context, and ToneDisc gives its glyph the tone's class; on native too, where these three icons drew in the foreground before, they now take the rail tint, the muted grey and the tone colour. An icon in app code that relied on a parent element's CSS colour must now set its own `className`.
