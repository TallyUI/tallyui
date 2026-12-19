---
"@tallyui/components": patch
---

Button labels take v2's sizes: a default-size Button's label grows from 13 to 14 px (`text-base`), an `lg` label from 14 to 16 px (`text-lg`), and `sm` and `icon` labels stay at 13 px. To match v2, four buttons that v2 draws small become `size="sm"` (OrderNoteSheet custom-field Remove, RefundForm Retry, PrinterForm Find printers, RegisterPanel movement Undo), ReaderConnection's settings link and OrderEditForm's row Save verb become default size, and the help links in printing, tax and barcode settings drop their 12 px override to read v2's 13 px.
