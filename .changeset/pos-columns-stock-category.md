---
'@tallyui/components': minor
'@tallyui/pos': minor
---

The till product columns show stock as the stock status badge, both under the name and in the Stock column, so Out of Stock and On Backorder show and untracked stock reads In Stock. A Categories column, off by default, joins the category names and sorts by them; `TABLE_COLUMN_CHOICES` gains `category` (a stored value without it reads `category: false`), and `CatalogueSettingsForm` gets its switch.
