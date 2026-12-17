---
'@tallyui/pos': patch
---

Choose another register is no longer undone by Take over (#2494). If the till stopped part-way through an abandon, Take over now finishes the abandon and refuses with `RegisterSessionRequiredError`, so the commands the abandon rejected can't be stranded behind a session the store reopened. The start-up adoption pass also leaves a take-over that is still waiting for the store, or that the store applied, as it is.
