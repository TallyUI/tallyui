---
'@tallyui/pos': minor
---

`useSale()` returns `switching`, which is true while `park()`, `resume()` or `switchSale()` is in flight, including a resume that a parked-sales list makes (#2036). Unlike `registerView().saving`, it re-renders the screen when it changes. Lock anything that unmounts the sale, such as Sign out or Hand over, on `saving || switching`: a sale unmounted mid-resume has already removed its draft, along with any payment the draft held. `saving` is unchanged and still means a completion.
