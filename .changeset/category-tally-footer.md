---
'@tallyui/components': minor
---

At the category browse root (`categoryBrowse="tiles"`), the tally now sits on `Catalogue`'s footer line, outside the scrolling tiles, where WCPOS v2 puts it. Until now it was the last item inside the scroll. With no `footer` the line reads "3 categories · 43 products" as before. With a `footer` the line reads "3 categories ·" followed by your footer (v2's "3 categories · Showing 20 of 43"). Inside a category or a search, the footer line shows only your footer, as before.
