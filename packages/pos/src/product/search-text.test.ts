import { describe, expect, it } from 'vitest';
import { searchMatcher } from './search-text';

const finds = (search: string, ...texts: (string | number | null | undefined)[]) => searchMatcher(search)(texts);

describe('searchMatcher', () => {
  it('folds capitals and accents on both sides', () => {
    expect(finds('CRÈME', 'creme')).toBe(true);
    expect(finds('creme', 'CRÈME')).toBe(true);
  });

  it('matches NFC against NFD, both ways round', () => {
    expect(finds('crème'.normalize('NFC'), 'Crème'.normalize('NFD'))).toBe(true);
    expect(finds('crème'.normalize('NFD'), 'Crème'.normalize('NFC'))).toBe(true);
  });

  it('needs every word, each from any of the texts', () => {
    expect(finds('blue tee', 'Tee', 'Blue')).toBe(true);
    expect(finds('blue mug', 'Tee', 'Blue')).toBe(false);
  });

  it('splits at a no-break space, a tab and a control character', () => {
    for (const gap of ['\u00a0', '\t', '\u001d']) expect(finds(`blue${gap}tee`, 'Tee, blue')).toBe(true);
  });

  it('reads a number as its digits, and null and undefined as no text', () => {
    expect(finds('421', 4211)).toBe(true);
    expect(finds('0', 0)).toBe(true);
    expect(finds('null', null, undefined)).toBe(false);
    expect(finds('undefined', null, undefined)).toBe(false);
  });

  it('drops the punctuation around a word and keeps it inside', () => {
    expect(finds('"tee", +blue!', 'Blue Tee')).toBe(true);
    expect(finds('0.4', 'Bolt 0.4')).toBe(true);
    expect(finds('0.4', 'Bolt 04')).toBe(false);
    expect(finds('tee - blue', 'Blue Tee')).toBe(true);
  });

  it('blank text matches everything, text with no word in it matches nothing', () => {
    for (const blank of ['', '  ', '\t']) expect(finds(blank, null)).toBe(true);
    for (const none of ['--', ' ( ) ']) expect(finds(none, 'Tee -- ( )')).toBe(false);
  });
});
