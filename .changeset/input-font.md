---
'@tallyui/components': minor
---

Text inputs (InputField, Textarea, the combobox search and every form field) now draw the chosen type set's face, as Text does: the numbers face for `tabular-nums`, none for an explicit `font-mono`/`font-sans`/`font-serif`, and the caller's `style` last. Without a FontProvider, nothing changes (#1581).
