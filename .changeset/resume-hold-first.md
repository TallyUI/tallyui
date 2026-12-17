---
"@tallyui/pos": patch
---

`resume()` no longer loses a parked sale when the sale screen closes mid-resume (#2496).

- **Hold, then remove.** The hook now holds the restored sale first and removes the parked draft after that.
- **Screen closed before the remove.** Nothing is removed, and `resume()` resolves to "The sale screen closed while the sale was being resumed; resume it again".
- **Screen closed during the remove.** The draft is put back exactly as read, and `resume()` resolves to the same refusal.
- **The remove fails.** The hook lets go of the held sale and rethrows the remove error, so the draft can be resumed again.
- **A second safeguard.** Since every sale action now refuses during the move (below), the held sale can't change while its draft is removed. If it did change anyway, the hook would write the change to the draft before letting the sale go. If that write also failed, the hook would keep the sale in memory.
- **The current sale changed before the draft was held.** The draft is now left untouched. Before, it was removed and written again.
- **Every sale action refuses while a draft moves (#2507).** While `park()`, `resume()` or `switchSale()` is in flight, every action that changes the sale changes nothing and reports `SALE_SAVING`. This covers line and total edits, tenders, voids and releases, `complete()`, `newSale()`, `continueSale()`, `openStoreOrder()`, and a second `park`, `resume` or `switch`. Autosave and the restore lookup carry on as before.
- **A switch runs the restore lookup.** `switchSale()` into a draft with an unchecked card leg now runs the automatic restart lookup, as `resume()` does. Before, the lookup was refused because the switch still held its move.
- **No parking during a reader collect.** While the sale's own `collectTerminalLeg` is waiting on the reader, `park()` resolves to "Finish or cancel the payment before parking the sale" and writes no draft, even if the host has left the tender. Before, the sale could be parked with the card leg pending; a capture then came back `unrecorded`, and the resumed leg could not be checked.
