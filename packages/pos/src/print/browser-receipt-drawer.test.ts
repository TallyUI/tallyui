// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createBrowserReceiptDrawer } from './browser-receipt-drawer';

const size = { widthDots: 384, paper: '58mm' } as const;

it('U1 creates a drawer without a document and rejects only when drawing', async () => {
  vi.stubGlobal('document', undefined);
  try {
    const draw = createBrowserReceiptDrawer();
    await expect(draw('', size)).rejects.toEqual(new Error('there is no document to draw in'));
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['<div></div>', '<div data-receipt-chars="0"></div>', '<div data-receipt-chars="x"></div>'])(
  'U2 rejects an invalid layout without leaving a host for %s', async (html) => {
    const draw = createBrowserReceiptDrawer({ document });
    await expect(draw(html, size)).rejects.toEqual(new Error('the receipt has no layout to draw'));
    expect(document.body.childNodes).toHaveLength(0);
  },
);
