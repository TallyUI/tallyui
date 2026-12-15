import { describe, expect, it } from 'vitest';
import { decodeHtmlEntities } from '../traits/decode-entities';

describe('decodeHtmlEntities', () => {
  it('decodes an ampersand in a name', () => {
    expect(decodeHtmlEntities('Fish &amp; Chips')).toBe('Fish & Chips');
  });

  it('decodes angle brackets and quotes', () => {
    expect(decodeHtmlEntities('&lt;b&gt; &quot;Q&quot; &#039;s&#39; &apos;')).toBe(`<b> "Q" 's' '`);
  });

  it('decodes decimal and hexadecimal code points', () => {
    expect(decodeHtmlEntities('&#8217;&#x2019;&#X2019;')).toBe('’’’');
  });

  it('decodes only one layer', () => {
    expect(decodeHtmlEntities('&amp;amp; &amp;lt;')).toBe('&amp; &lt;');
  });

  it('preserves ordinary text and unrecognised or invalid entities', () => {
    for (const value of ['AT&T', '&unknown;', '&AMP;', '&#0;', '&#x110000;', '&#xD800;', '&amp', 'Organic']) {
      expect(decodeHtmlEntities(value)).toBe(value);
    }
  });

  it('decodes a non-breaking space', () => {
    expect(decodeHtmlEntities('a&nbsp;b')).toBe('a\u00a0b');
  });

  it('decodes Latin-1 names', () => {
    expect(decodeHtmlEntities('Caf&eacute; &Eacute;cole &copy; &szlig; &yuml; &iexcl;')).toBe('Café École © ß ÿ ¡');
  });

  it('decodes typographic names', () => {
    expect(decodeHtmlEntities('Men&rsquo;s &ldquo;Q&rdquo; a&ndash;b a&mdash;b &hellip; &euro;5 &trade; &Yuml; &OElig;'))
      .toBe('Men’s “Q” a–b a—b … €5 ™ Ÿ Œ');
  });

  it('keeps names it does not know, case-sensitively', () => {
    for (const value of ['&EACUTE;', '&Rsquo;', '&constructor;', '&toString;', '&eacute', '&e acute;']) {
      expect(decodeHtmlEntities(value)).toBe(value);
    }
  });

  it('maps numeric 128 to 159 through Windows-1252', () => {
    expect(decodeHtmlEntities('&#150;')).toBe('–');
    expect(decodeHtmlEntities('&#x96;')).toBe('–');
    expect(decodeHtmlEntities('&#128;')).toBe('€');
    expect(decodeHtmlEntities('&#146;')).toBe('’');
    expect(decodeHtmlEntities('&#159;')).toBe('Ÿ');
    expect(decodeHtmlEntities('&#129;')).toBe('\u0081');
  });

  it('decodes the first and last Latin-1 entries by position', () => {
    expect(decodeHtmlEntities('&iexcl;')).toBe('¡');
    expect(decodeHtmlEntities('&yuml;')).toBe('ÿ');
    expect(decodeHtmlEntities('&times;')).toBe('×');
    expect(decodeHtmlEntities('&divide;')).toBe('÷');
  });
});
