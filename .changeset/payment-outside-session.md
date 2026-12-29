---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The closing report now names payments taken while no register session was open: the sale, the method, the amount, the time, and whether the payment is counted in the session being closed. The register that took a payment names it once, and a register that counts it names it too. No figure changes. Stored orders move to schema version 37, so a till cannot go back to an earlier release's database.
