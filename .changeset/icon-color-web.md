---
'@tallyui/components': patch
---

On web, an icon with no `color` now draws in its TextClassContext's or its own text class, else `text-foreground`, as on native, instead of the browser's default black. An icon that relied on a parent element's CSS colour must now set its own `className`.
