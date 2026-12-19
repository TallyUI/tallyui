---
'@tallyui/components': patch
---

Button keeps hover and press state only for the `outline-destructive` variant, so other Buttons no longer re-render on hover and press; caller hover and press handlers still run on both the Pressable and `asChild` paths.
