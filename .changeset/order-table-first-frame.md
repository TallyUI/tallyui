---
'@tallyui/components': patch
---

OrderTable and CustomersList draw their first frame from the window width, so a cold load at 390 shows no squashed table heads and a 1280 window shows no rows flashing before the table. The RecordTabs and Dialog close buttons give a coarse pointer a 44 px target.
