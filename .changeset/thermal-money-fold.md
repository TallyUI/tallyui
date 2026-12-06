---
'@tallyui/pos': minor
---

Thermal templates print a currency symbol the code page lacks as its ISO code: `€9.52` prints as `EUR 9.52` on cp437 instead of `?9.52`, and stays `€` on cp858. `foldText` does this for every ESC/POS text, so the template path and `encodeEscPos` agree; the code and its amount wrap as one word, and a fixed-width `<col>` whose longest word does not fit widens into the row's `*` columns, so a large total stays on one right-aligned line. `renderEscpos` and `encodeThermalTemplate` take `cut: false` to skip `<cut>` nodes; pass a printer profile's `autoCut ?? true`.
