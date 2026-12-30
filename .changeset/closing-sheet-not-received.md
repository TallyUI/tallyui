---
'@tallyui/pos': minor
'@tallyui/components': minor
---

The closing sheet says when the store has not received the closing: that it still waits to be sent, or that the store refused it or something before it, and that it is saved on this device. `useRegisterSession` returns this as `lastClosureSending` (`'waiting'`, `'refused'` or `undefined`). A till that sends no register commands shows nothing new.
