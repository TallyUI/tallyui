---
'@tallyui/pos': minor
---

`SaleTaxContext` gains `unknown?: true`, for a platform `taxContextFor` that cannot place an address in a tax zone (`saleTaxContexts` never sets it). At order.create 11 or above, `useSale` refuses a hand-entered address in an unknown zone with `ADDRESS_ZONE_UNKNOWN`, and `startTender` refuses a sale still holding one wherever Clear works right now; Clear is then the way out. New pure exports `addressClearAllowed(sale, current, cleared)` and `addressTenderRefusal(sale, zone, cleared, orderCreate)`, which use the same rule, so a host's disabled reason and the hook never disagree. An address the platform cannot place in a tax zone, on a sale that has already taken money where clearing the address would change the tax, is sent as information and does not block the sale: its amounts stay as they are and no `taxAddress` is sent. A customer's prefilled address stays allowed. A sale in an unknown zone is finalized with no `taxAddress`.
