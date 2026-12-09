---
'@tallyui/components': patch
---

`ProductTable` without the add column: Space on a focused row selects it again, as Enter does, and does not scroll the page or the table. This regressed in 6.21.0 (#2043) when the row became `role="row"`, because react-native-web treats Space as a press only on button-like elements. On iOS and Android these rows are now announced as buttons. With the add column nothing changes: the row is a pointer target only, and the + is the keyboard and screen-reader way in.
