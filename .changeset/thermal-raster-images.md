---
'@tallyui/pos': minor
---

Thermal templates now print `<image>` (a store logo, say) on ESC/POS, StarPRNT and Star Line printers. Images are prepared before the encode: `thermalTemplateImages(template, data, { load })` calls your `load(src)` once per distinct image source and width, which fetches and decodes it to RGBA pixels (`RgbaPixels`; a canvas `ImageData` fits). It returns the bitmaps, which you pass to `encodeThermalTemplate` or `renderEscpos` as `images`.

- The `width` attribute is in printer dots (200 when absent). It is capped at 384 dots for 32 columns or fewer and 576 otherwise, and rounded down to a multiple of 8. Pass the same `columns` to `thermalTemplateImages` and to the encode, or leave both to the template's paper width.
- Transparent pixels print white, and the image is Atkinson-dithered.
- An image that fails, decodes to nothing (or to fewer bytes than width × height × 4) or takes longer than 10 seconds is skipped, and the receipt still prints. Without `images`, an `<image>` prints nothing, as before.

Also new: `prepareThermalImages` for a parsed template, `rasterizeImage`, `maxImageDots`, `thermalImageKey`, `THERMAL_IMAGE_DOTS`, the `ThermalBitmap` and `PrepareThermalImagesOptions` types, and an `image()` command on every printer command builder, which throws a RangeError for a bitmap whose width is not a positive multiple of 8 or whose data is short.
