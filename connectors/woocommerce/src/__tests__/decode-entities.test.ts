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
});
