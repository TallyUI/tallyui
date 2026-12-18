---
'@tallyui/components': patch
---

Toast titles, descriptions and the close ✕ now take the toast's own ink, so they are readable in dark mode (they were black). Warning toasts draw their ✕ in the warning ink, as WCPOS v2 does. `ToastClose` takes an optional `iconClassName` for its glyph.
