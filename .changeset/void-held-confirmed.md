---
'@tallyui/components': patch
---

Cancel payment on a held server card leg now voids the leg locally only when the provider confirms the cancel. A refused, failed or empty answer keeps the leg held and capture-barred, and shows "The reader couldn't void it: {reason}" under the leg; pressing Cancel payment again sends one new cancel (#1889).
