---
"@tallyui/core": minor
"@tallyui/pos": minor
---

The till can record a refund that went back only in part. Only the amount returned lowers the expected drawer balance. The rest appears as "Refunds owed" on the Z and in the live drawer view. No connector sends `owed` yet.

With a transport that provides `readRefund`, a refund now stays pending when the returned and owed amounts in a send's answer add up to a different total than the till asked for.
