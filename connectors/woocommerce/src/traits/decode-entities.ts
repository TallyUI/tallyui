const namedEntities: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
};

/** WordPress returns term names HTML-escaped. */
export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d+)|#[xX]([\da-fA-F]+));/g,
    (entity, name, decimal, hex) => {
      if (name) return namedEntities[name];
      const codePoint = hex ? parseInt(hex, 16) : parseInt(decimal, 10);
      return codePoint >= 1 && codePoint <= 0x10ffff && !(codePoint >= 0xd800 && codePoint <= 0xdfff)
        ? String.fromCodePoint(codePoint) : entity;
    });
}
