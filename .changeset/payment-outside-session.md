---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The closing report now names payments taken while the till knew no open register session: the sale, the method, the amount, the time, and whether the payment is counted in the session being closed. The register that took a payment names it once, and a register that counts it names it too. A payment of a completed sale that was taken before the register first opened on this till is not named by that register. No figure changes. `registerView()` of a sale has a new `outsideSessionLegs`; an app that builds the live sale object itself can leave it out. An app without register sessions stores the mark on its orders too, and shows nothing new. Stored orders move to schema version 37, so a till cannot go back to an earlier release's database.
