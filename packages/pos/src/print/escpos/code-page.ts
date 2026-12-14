import { formatMoney, moneyToMajor } from '@tallyui/core';

/**
 * Character tables for ESC/POS text. WCPOS v2 (monorepo main) leaves the code page to
 * `@point-of-sale/receipt-printer-encoder`; here four fixed tables cover Latin, Cyrillic and Greek receipts without a dependency.
 * `high` holds the characters for bytes 0x80-0xFF; `id` is the `ESC t n` table number from the `epson` row of `codepageMappings` (line 3488). `starId` is the Star
 * `ESC GS t n` table number, from `codepageMappings['star-prnt'].star` in receipt-printer-encoder 4.0.1 (line 3501).
 */
export const ESCPOS_CODE_PAGES = {
  cp437: {
    id: 0,
    starId: 1,
    high: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀'
      + 'αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00A0',
  },
  // PC850 with the euro sign at 0xD5.
  cp858: {
    id: 19,
    starId: 4,
    high: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤'
      + 'ðÐÊËÈ€ÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00AD±‗¾¶§÷¸°¨·¹³²■\u00A0',
  },
  // Cyrillic (Russian, Belarusian; Ukrainian except Ґ ґ).
  cp866: {
    id: 17,
    starId: 10,
    high: 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмноп░▒▓│┤╡╢╖╕╣║╗╝╜╛┐'
      + '└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀рстуфхцчшщъыьэюяЁёЄєЇїЎў°∙·√№¤■\u00A0',
  },
  // Greek, with the tonos vowels.
  cp737: {
    id: 14,
    starId: 15,
    high: 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρσςτυφχψ░▒▓│┤╡╢╖╕╣║╗╝╜╛┐'
      + '└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀ωάέήϊίόύϋώΆΈΉΊΌΎΏ±≥≤ΪΫ÷≈°∙·√ⁿ²■\u00A0',
  },
} as const;

export type EscPosCodePageName = keyof typeof ESCPOS_CODE_PAGES;
export interface EscPosCodePage { id: number; high: string; starId?: number }

/** The named page; cp437 (ESC/POS table 0, the usual default) when the name is absent or unknown. */
export function resolveCodePage(name?: string): EscPosCodePage {
  return ESCPOS_CODE_PAGES[name as EscPosCodePageName] ?? ESCPOS_CODE_PAGES.cp437;
}

const PRINTABLE_ASCII = /^[\x20-\x7E]$/;
// These Cyrillic letters look identical to their Latin counterparts.
const CYRILLIC_TO_LATIN: Record<string, string> = {
  '\u0406': 'I', '\u0456': 'i', '\u0408': 'J', '\u0458': 'j', '\u0405': 'S', '\u0455': 's',
};
const CURRENCY_CODES: Record<string, string> = {
  '€': 'EUR', '₹': 'INR', '₩': 'KRW', '₺': 'TRY', '₽': 'RUB', '₪': 'ILS',
  '₫': 'VND', '₱': 'PHP', '₦': 'NGN', '₴': 'UAH', '₡': 'CRC', '₲': 'PYG',
  '₵': 'GHS', '₸': 'KZT', '₼': 'AZN', '₾': 'GEL', '฿': 'THB',
};

/**
 * The result is what the page prints, and its `length` is the columns it takes. v2's
 * `normalizeThermalText` first (dashes and the minus sign to `-`, curly quotes to ASCII, no-break and thin
 * spaces to a space); an unambiguous currency symbol the page lacks becomes its ISO code, as in v2's
 * `format-money.ts`. A character the page has stays; `×` becomes `x`; missing Cyrillic lookalikes become Latin letters; an accented letter outside the
 * page loses its accent when the bare letter prints (`ź` → `z`, `Ѐ` → `Е` on cp866); anything else prints as `?`.
 * As in Intl's code display, a no-break space joins the code and amount so wrapping keeps them together; the builder prints it as a space.
 */
export function foldText(text: string, page: EscPosCodePage): string {
  const normalized = text
    .replace(/[\u2010-\u2014\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u00A0\u202F\u2009\u2007]/g, ' ')
    .replace(/( ?)(\p{Sc})( ?)/gu, (match, before, symbol, after, offset: number, source: string) => {
      const code = CURRENCY_CODES[symbol];
      if (!code || page.high.includes(symbol)) return match;
      return (/\d/.test(source.charAt(offset - 1)) ? '\u00a0' : before) + code
        + (/\d/.test(source.charAt(offset + match.length)) ? '\u00a0' : after);
    });
  return Array.from(normalized, (char) => {
    if (char === '\n' || char === '\u00a0' || PRINTABLE_ASCII.test(char) || page.high.includes(char)) return char;
    if (char === '\u00D7') return 'x';
    const latin = CYRILLIC_TO_LATIN[char];
    if (latin) return latin;
    const base = char.normalize('NFD').replace(/[\u0300-\u036F]/g, '');
    return Array.from(base).length === 1 && (PRINTABLE_ASCII.test(base) || page.high.includes(base)) ? base : '?';
  }).join('');
}

/** v2 format-money.ts: money for `page`; when the page cannot print the formatted currency symbol, the ISO code instead. */
export function escposMoney(page: EscPosCodePage): (minor: number, currency: string) => string {
  return (minor, currency) => {
    const formatted = formatMoney({ amount: minor, currency }) ?? '';
    if (!foldText(formatted, page).includes('?')) return formatted;
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'code' })
      .format(moneyToMajor({ amount: minor, currency }));
  };
}
