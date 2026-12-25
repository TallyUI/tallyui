import type { DrawReceipt } from './escpos/receipt-image';

// Keep the images in the inert template document until every remote URL is gone.
async function inlineImages(wrapper: HTMLElement, base: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    await Promise.all(Array.from(wrapper.querySelectorAll('img'), async (image) => {
      const src = image.getAttribute('src');
      if (!src) return image.remove();
      if (/^data:/i.test(src)) return;
      try {
        const response = await fetch(new URL(src, base), { credentials: 'same-origin', signal: controller.signal });
        if (!response.ok) return image.remove();
        const blob = await response.blob();
        if (!blob.type.startsWith('image/')) return image.remove();
        image.src = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      } catch {
        image.remove();
      }
    }));
  } finally {
    clearTimeout(timer);
  }
}

/** Draw the self-contained HTML from receiptImageHtml in an isolated browser layout. */
export function createBrowserReceiptDrawer(options: { document?: Document } = {}): DrawReceipt {
  return async (html, { widthDots }) => {
    const doc = options.document ?? globalThis.document;
    if (!doc) throw new Error('there is no document to draw in');

    const template = doc.createElement('template');
    template.innerHTML = html;
    const first = template.content.firstElementChild;
    const awaiting = first?.matches('div[data-receipt-awaiting-store]:not([data-receipt-chars])') ? first : null;
    const root = awaiting ? awaiting.nextElementSibling : first;
    const chars = root?.getAttribute('data-receipt-chars') ?? '';
    const columns = Number(chars);
    if (root?.localName !== 'div' || !/^\d+$/.test(chars) || !Number.isInteger(columns) || columns <= 0) {
      throw new Error('the receipt has no layout to draw');
    }

    const inert = template.content.ownerDocument;
    const wrapper = inert.createElement('div');
    const style = inert.createElement('style');
    style.textContent = `
      :host {
        all: initial !important; position: fixed !important; left: -10000px !important; top: 0 !important;
        pointer-events: none !important; direction: ltr !important;
      }
      [data-receipt-awaiting-store] {
        font-size: 13px; line-height: 1.4; text-align: center;
        padding-top: 16px; color: black; background: white;
      }
      [data-receipt-chars] { padding-left: 0 !important; padding-right: 0 !important; }
    `;
    wrapper.style.fontFamily = (root as HTMLElement).style.fontFamily;
    wrapper.style.fontSize = '13px';
    wrapper.style.width = `${columns}ch`;
    wrapper.append(style);
    if (awaiting) wrapper.append(awaiting);
    wrapper.append(root);
    await inlineImages(wrapper, doc.baseURI);

    const host = doc.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.attachShadow({ mode: 'closed' }).append(wrapper);
    doc.body.append(host);
    try {
      await Promise.all(Array.from(wrapper.querySelectorAll('img'), (image) => image.decode().catch(() => image.remove())));
      await doc.fonts?.ready;
      const { width, height } = wrapper.getBoundingClientRect();
      if (!width || !height) throw new Error('the receipt has no size');
      const heightDots = Math.ceil(height * widthDots / width);
      if (heightDots > 16000) throw new Error('the receipt is too long to draw as one image');

      // XML 1.0 excludes control characters and unpaired surrogates.
      const xml = new XMLSerializer().serializeToString(wrapper)
        .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${widthDots}" height="${heightDots}" viewBox="0 0 ${width} ${height}">` +
        `<foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`;
      const picture = new Image();
      await new Promise<void>((resolve, reject) => {
        picture.onload = () => resolve();
        picture.onerror = () => reject(new Error('the browser could not draw the receipt'));
        picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      });

      const canvas = doc.createElement('canvas');
      canvas.width = widthDots;
      canvas.height = heightDots;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('the browser has no canvas to draw on');
      context.fillStyle = 'white';
      context.fillRect(0, 0, widthDots, heightDots);
      context.drawImage(picture, 0, 0);
      return context.getImageData(0, 0, widthDots, heightDots);
    } finally {
      host.remove();
    }
  };
}
