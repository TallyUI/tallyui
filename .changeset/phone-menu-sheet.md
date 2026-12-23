---
'@tallyui/components': minor
'@tallyui/primitives': minor
---

On a phone, menus and pick lists now slide up from the bottom of the screen, as wide as the screen, with everything behind them dimmed. They are easier to reach and to read, and a tap outside closes only the menu. Tablets and computers look the same as before. A menu inside a menu is laid out flat, under its own small heading.

For app developers: wrap a native app's root in the new `SheetInsetProvider` so the last row stays above the phone's home indicator. The `Select` primitive's `Content` takes `presentation="sheet"`.
