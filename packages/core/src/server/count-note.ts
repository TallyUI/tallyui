/** The longest count note a closure sends, in code points (register contract 5, #1218); the count screen's note field caps input at this. */
export const COUNT_NOTE_MAX_CODE_POINTS = 1000

/**
 * The count note as a closure sends it (register contract 5, #1218), or undefined when the value is not a string or nothing is left.
 * Removes NUL and every other control character (U+0000–U+001F except the line feed U+000A, U+007F–U+009F) and lone surrogates;
 * keeps line feeds; trims; cuts to COUNT_NOTE_MAX_CODE_POINTS code points; trims again.
 */
export function countNoteOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const cleaned = Array.from(value).filter(character => {
    const point = character.codePointAt(0)!
    return (point >= 0x20 || point === 0x0a) && !(point >= 0x7f && point <= 0x9f) && !(point >= 0xd800 && point <= 0xdfff)
  }).join('').trim()
  return Array.from(cleaned).slice(0, COUNT_NOTE_MAX_CODE_POINTS).join('').trimEnd() || undefined
}
