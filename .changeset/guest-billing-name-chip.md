---
'@tallyui/components': patch
---

CustomerDropdown takes an optional `addresses` prop (the sale's addresses). For a guest sale the chip now shows the person on them, as WCPOS v2's cart chip does: the billing first and last name, or the shipping name when billing has none, with that name's initials on the avatar. A guest with no name but a billing email shows the email beside the Guest glyph. With no name and no email the chip still reads Guest. A selected customer's chip is unchanged.
