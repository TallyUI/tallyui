---
'@tallyui/components': patch
---

The full-screen overlay under `DropdownMenuContent`, `SelectContent` and `ContextMenuContent` is now hidden from screen readers on the web as well as on native: it carries `aria-hidden`. react-native-web drops `accessibilityElementsHidden`, so before, a web screen reader could reach the overlay. The register closure sheet's decorative ✓ is hidden the same way.
