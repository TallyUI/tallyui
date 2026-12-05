---
'@tallyui/pos': patch
---

Printed, thermal and store-template receipts show what a reopened sale paid back (Cash returned, Refund owed), and a store template's first print can take the stored sale.

On the WCPOS receipt, a cash leg that paid back prints what was handed over (a leg cut to 0 included), so paid less change equals the total. `refundDue` stays in the template data for older templates. Each WCPOS cash payment row's change includes the cash returned from it.
