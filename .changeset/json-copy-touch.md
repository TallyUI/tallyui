---
'@tallyui/components': patch
'@tallyui/theme': patch
---

`JsonTree`'s `copyOnHover` hides its copy buttons only on devices that can hover (a new `can-hover` variant in the theme's tokens), so touch-only web browsers always show them.
