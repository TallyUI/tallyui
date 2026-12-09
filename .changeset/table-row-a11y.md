---
'@tallyui/components': patch
---

ProductTable: pressable rows keep role row (no button wrapping the cells); with the add column the row is a pointer target only and the add button is the way in. CustomersList and ProductTable pointer-only rows set focusable={false} for Android.
