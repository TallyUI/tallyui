---
'@tallyui/components': patch
---

`RefundForm` keeps a refund quantity that is above what is left to refund in the box, shows the message under the line, and blocks the refund until the cashier corrects it. Before, the box went back to the older quantity, and that quantity could be refunded. The same happens when another refund of the order arrives in `refunds` and leaves less than the cashier chose: the confirmation closes and nothing is sent. While a quantity is too high, the refund total is zero and `onSelectionChange` is not called. While a refund is being sent, the form keeps showing the amount it sent, even if that refund already arrives in `refunds`. A number too large for the keypad now shows the keypad's own message under the line.
