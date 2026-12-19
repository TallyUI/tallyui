// v2's regular-weight label has a fixed 288px column; the row's 12px gap puts the field 300px in.
// Use lg rather than md: beside SettingsLayout's w-56 nav, 288 + 12 + 320 px won't fit below about 908 px.
export const BARCODE_LABEL_COLUMN = 'lg:w-72 lg:flex-none';
// v2's PropertyRow key uses Text variant="key" (text-muted-foreground text-sm in the ladder, regular weight).
export const BARCODE_LABEL = 'font-normal text-muted-foreground';

// v2 settings-section.tsx uses border-border border-t-hairline -mt-1 pt-4. TallyUI has no hairline width, so use a 1px rule.
// In a gap-3 host, mt-1 puts the rule 16 px under the last row, and pt-4 puts the title 16 px under it (the flat header has no padding), as v2's gap-5, -mt-1 and pt-4 do.
export const BARCODE_SECTION_DIVIDER = 'mt-1 border-t border-border pt-4';
