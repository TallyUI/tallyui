// Desk guard 19 Dec: v2's 14 px default Button label must not wrap, get cut off or grow these rows. ROWFIT lines log heights for before/after comparison.
import { test, expect, type Page, type Locator } from '@playwright/test';
import { parityShot } from './parity-shot';

async function openRegister(page: Page) {
  await page.goto('/pos/register/count');
  await expect(page.getByTestId('count-close')).toBeVisible();
}

async function openCart(page: Page, width: number) {
  await page.goto('/pos/split-sale');
  await page.getByTestId('product-tile-Shirt').click();
  if (width < 768) await page.getByText('Cart', { exact: true }).first().click();
}

async function openRefund(page: Page) {
  await page.goto('/pos/order-detail');
  await expect(page.getByTestId('order-detail-page')).toBeVisible();
  await page.getByTestId('order-detail-refund').click();
  await expect(page.getByTestId('refund-modal')).toBeVisible();
  await page.getByTestId('refund-qty-901').getByText('+', { exact: true }).click();
}

const rows: {
  name: string;
  maxLines?: number;
  open(page: Page, width: number): Promise<void>;
  row(page: Page): Locator;
}[] = [
  {
    name: 'register-footer',
    open: openRegister,
    row: (page) => page.getByTestId('count-close').locator('..'),
  },
  {
    name: 'tender-tiles',
    // Tiles are Pressables, not Buttons; tender-tiles-phone.spec.ts allows their captions two lines on a phone.
    maxLines: 2,
    async open(page, width) {
      await openCart(page, width);
      await page.getByTestId('cart-checkout').click();
    },
    row: (page) => page.getByTestId('tender-methods'),
  },
  {
    name: 'cart-foot',
    open: openCart,
    row: (page) => page.getByTestId('cart-checkout').locator('..'),
  },
  {
    name: 'cart-line-actions',
    async open(page) {
      await page.goto('/pos/sale-charges');
      await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      const shirt = page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' });
      await shirt.getByRole('button', { name: 'Edit total of Shirt', exact: true }).click();
      const actions = shirt.getByTestId('cart-line-strip-actions');
      const rowBox = (await shirt.boundingBox())!;
      await expect.poll(async () => {
        const box = (await actions.boundingBox())!;
        return Math.abs(box.x + box.width - (rowBox.x + rowBox.width));
      }).toBeLessThanOrEqual(1);
    },
    row: (page) => page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' }).getByTestId('cart-line-strip-actions'),
  },
  {
    name: 'refund-actions',
    open: openRefund,
    row: (page) => page.getByTestId('refund-cancel').locator('..'),
  },
  {
    name: 'order-detail-footer',
    async open(page) {
      await page.goto('/pos/order-detail');
      await page.getByTestId('order-detail-actions').scrollIntoViewIfNeeded();
    },
    row: (page) => page.getByTestId('order-detail-actions'),
  },
  {
    name: 'receipt-footer',
    async open(page) {
      await page.goto('/pos/receipt-sheet?open=1');
    },
    row: (page) => page.getByTestId('receipt-footer'),
  },
];

for (const size of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  const { width, height } = size;
  for (const { name, open, row, maxLines = 1 } of rows) {
    test(`(fit) ${name} at ${width}x${height}: ${maxLines === 1 ? 'every label on one line' : `labels on ${maxLines} lines at most`}, none cut off`, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, width);
      const target = row(page);
      await expect(target).toBeVisible();
      await page.screenshot({
        path: parityShot(`docs/v2-parity/screens/tallyui/button-text/${name}-${width}.png`),
      });

      const { rowHeight, leaves } = await target.evaluate((row) => {
        const buttons = Array.from(row.querySelectorAll('[role="button"]'));
        if (row.matches('[role="button"]')) buttons.unshift(row);
        const leaves = buttons.flatMap((button) => {
          const buttonRect = button.getBoundingClientRect();
          const id = button.closest('[data-testid]')?.getAttribute('data-testid');
          return Array.from(button.querySelectorAll('*')).filter(
            (child) => child.childElementCount === 0 && (child.textContent ?? '').trim() !== '',
          ).map((leaf) => {
            const range = document.createRange();
            range.selectNodeContents(leaf);
            const tops = Array.from(range.getClientRects())
              .filter((rect) => rect.width > 0)
              .map((rect) => Math.round(rect.top));
            const leafRect = leaf.getBoundingClientRect();
            const cut = leaf.scrollWidth > leaf.clientWidth + 1 ||
              leafRect.left < buttonRect.left - 1 || leafRect.right > buttonRect.right + 1;
            return { button: id, text: leaf.textContent!.trim(), lines: new Set(tops).size, cut };
          });
        });
        return { rowHeight: row.getBoundingClientRect().height, leaves };
      });
      console.log('ROWFIT ' + JSON.stringify({ row: name, width, height: Math.round(rowHeight) }));
      expect(leaves.length).toBeGreaterThan(0);
      for (const leaf of leaves) {
        const message = `${leaf.button} "${leaf.text}"`;
        expect(leaf.lines, message).toBeGreaterThanOrEqual(1);
        expect(leaf.lines, message).toBeLessThanOrEqual(maxLines);
        expect(leaf.cut, message).toBe(false);
      }
    });
  }

  test(`(size) a default Button label is 14 px at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize(size);
    const labelSize = (button: Element) => getComputedStyle(Array.from(button.querySelectorAll('*')).find(
      (child) => child.childElementCount === 0 && (child.textContent ?? '').trim() !== '',
    )!).fontSize;
    await openRegister(page);
    expect(await page.getByTestId('count-cancel').evaluate(labelSize)).toBe('14px');
    await openRefund(page);
    expect(await page.getByTestId('refund-cancel').evaluate(labelSize)).toBe('14px');
  });
}
