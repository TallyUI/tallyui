---
'@tallyui/components': patch
---

Search fields now have an accessible name (#2040). `SearchInput` used to point `aria-labelledby` at its icon, which has no text, so a search field without a caller-side workaround was announced with no name. It is now named by `aria-label`, else `accessibilityLabel`, else its placeholder. The `DropdownMenu` overlay also sets `focusable={false}` explicitly, as other overlay rows do (#2042); its `tabIndex={-1}` already kept it out of Android focus on React Native 0.81.
