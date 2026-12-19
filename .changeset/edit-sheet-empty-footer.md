---
'@tallyui/components': patch
---

ProductEditSheet draws no ruled foot for a `footer` that is an empty array or fragment, or one holding only what `draws()` counts as nothing (`null`, booleans, `''`, `0`, `NaN`) at any depth; a fragment or array with a real node still draws the foot. Tests now pin the card fill of the SKU and custom-field inputs as well as Name.
