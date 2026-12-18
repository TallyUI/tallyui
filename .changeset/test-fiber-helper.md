---
'@tallyui/components': patch
---

Component tests read classes and props through one shared fiber reader that reads the committed React tree, so a check after a rerender sees the new props. No runtime change.
