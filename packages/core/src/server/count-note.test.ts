// @vitest-environment node
import { expect, it } from 'vitest'
import { COUNT_NOTE_MAX_CODE_POINTS, countNoteOf } from './count-note'

it('N1: keeps an ordinary note and caps notes at 1000 code points', () => {
  expect(COUNT_NOTE_MAX_CODE_POINTS).toBe(1000)
  expect(countNoteOf('Float short by a euro')).toBe('Float short by a euro')
})

it('N2: removes controls other than line feeds before trimming', () => {
  expect(countNoteOf('  a\r\nb\tc\u0000d\u0007e\u007f f\u0085g  ')).toBe('a\nbcde fg')
})

it('N3: keeps internal line feeds', () => {
  expect(countNoteOf('one\n\ntwo')).toBe('one\n\ntwo')
  expect(countNoteOf('\nx\n')).toBe('x')
})

it('N4: removes lone surrogates but keeps surrogate pairs', () => {
  expect(countNoteOf('a\uD83Db')).toBe('ab')
  expect(countNoteOf('a\uDE00')).toBe('a')
  expect(countNoteOf('ok 😀')).toBe('ok 😀')
})

it('N5: cuts at 1000 code points and then trims trailing spaces', () => {
  expect(countNoteOf('é'.repeat(1000))).toBe('é'.repeat(1000))
  const cut = countNoteOf('😀'.repeat(1001))
  expect(cut).toBe('😀'.repeat(1000))
  expect(cut).toHaveLength(2000)
  expect(countNoteOf('a'.repeat(999) + ' b')).toBe('a'.repeat(999))
})

it('N6: omits a non-string or a note that cleans to nothing', () => {
  for (const value of [undefined, null, 5, {}, '', '   ', '\u0000\u0007', '\n\n']) expect(countNoteOf(value)).toBeUndefined()
})
