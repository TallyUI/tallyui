// v2's regular-weight label has a fixed 288px column; the row's 12px gap puts the field 300px in.
// Use lg rather than md: beside SettingsLayout's w-64 nav, 288 + 12 + 320 px won't fit below about 940 px.
export const BARCODE_LABEL_COLUMN = 'lg:w-72 lg:flex-none';
export const BARCODE_LABEL = 'font-normal';
