---
'@tallyui/components': patch
---

Search fields now have an accessible name (#2040). `SearchInput` used to point `aria-labelledby` at its icon, which has no text, so screen readers announced every search field without a name. It is now named by `aria-label`, else `accessibilityLabel`, else its placeholder. The `DropdownMenu` overlay also gets `focusable={false}`, so on Android it is no longer a TalkBack or hardware-keyboard stop (#2042).
