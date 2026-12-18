---
'@tallyui/components': patch
---

RegisterPicker's scroll area grows with `flex-grow` instead of `flex-1`, so its list keeps its content height when a host renders the picker without a height of its own, as the docs example does. The unreachable gate card still centres in a bounded picker, and a new e2e case at 640x360 pins that its top is never clipped and its "Register guide" link scrolls into reach.
