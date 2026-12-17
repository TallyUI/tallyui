---
"@tallyui/pos": patch
---

`resume()` no longer loses a parked sale when the sale screen closes mid-resume (#2496).

- **Hold, then remove.** The hook now holds the restored sale first and removes the parked draft after that.
- **Screen closed before the remove.** Nothing is removed, and `resume()` resolves to "The sale screen closed while the sale was being resumed; resume it again".
- **Screen closed during the remove.** The draft is put back exactly as it was read, with the same refusal.
- **The remove fails.** The hook lets go of the sale and rethrows, so the same draft resumes again cleanly, with no second copy of the sale.
- **The current sale changed during the resume.** The draft is now left untouched. Before, it was removed and written again.
