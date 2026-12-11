---
"@tallyui/components": patch
---

`ClosurePanel` reads its words from the catalogue as `closure_panel.*` keys, with `common.retry` and `common.close` reused. The keys cover:
- the title, loading and empty lines;
- the variance eyebrow, the Counted and Expected labels, and the non-cash tenders' "Counted …" and "Expected …" lines;
- the settled notice, a whole sentence per case with a plural pair for the recount count;
- the corrections list and the print error;
- the offline "Connect to recount" hint and the footer buttons.

The English is unchanged. Three things still come from shared English helpers until a later change: the variance word and result text (`varianceWord` / `varianceText`), and the non-cash tender headings (`tenderLabel`).
