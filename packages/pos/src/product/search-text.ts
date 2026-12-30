/** Lower case, with accents removed: "Crème" and "creme" fold to the same text. */
const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * The word match every TallyUI list searches with, as WCPOS v2's `searchText.ts` does. Give it the typed text and it
 * returns the test for one item's texts: every typed word must appear in them, in any order, whatever the capitals or
 * accents, and without the punctuation around the word (`(tee)` finds "Tee"; `0.4` keeps its point). Blank text
 * matches every item; text with no word in it, such as `--`, matches none.
 */
export function searchMatcher(search: string): (texts: ReadonlyArray<string | number | null | undefined>) => boolean {
  if (!search.trim()) return () => true;
  const terms = fold(search).split(/[\p{Z}\p{C}]+/u)
    .map((term) => term.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '')).filter(Boolean);
  if (!terms.length) return () => false;
  return (texts) => {
    const haystack = fold(texts.filter((text) => text != null).join(' '));
    return terms.every((term) => haystack.includes(term));
  };
}
