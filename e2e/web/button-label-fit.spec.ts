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
  await page.getByTestId('refund-qty-901').getByRole('button').click();
  await page.getByTestId('count-popover-step-up').click();
  await page.getByTestId('count-popover-done').click();
  await expect(page.getByTestId('count-popover-overlay')).toHaveCount(0);
}

async function settled(locator: Locator) {
  let previous: { height: number; x: number; y: number } | null = null;
  await expect.poll(async () => {
    const box = await locator.boundingBox();
    const stable = box !== null && box.height === previous?.height && box.x === previous.x && box.y === previous.y;
    previous = box;
    return stable;
  }).toBe(true);
}

const rows: {
  name: string;
  lg?: true;
  maxLines?: number;
  // Tallest the row may be, from the ROWFIT heights at PR #2837's head; main's 12 px labels fit them too.
  maxHeight: { 360: number; 1280: number };
  open(page: Page, width: number): Promise<void>;
  row(page: Page): Locator;
}[] = [
  {
    name: 'register-footer',
    lg: true,
    maxHeight: { 360: 153, 1280: 89 },
    open: openRegister,
    row: (page) => page.getByTestId('count-close').locator('..'),
  },
  {
    name: 'tender-tiles',
    maxHeight: { 360: 76, 1280: 64 },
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
    maxHeight: { 360: 56, 1280: 56 },
    open: openCart,
    row: (page) => page.getByTestId('cart-checkout').locator('..'),
  },
  {
    name: 'cart-line-actions',
    maxHeight: { 360: 38, 1280: 38 },
    async open(page) {
      await page.goto('/pos/sale-charges');
      await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      const shirt = page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' });
      await shirt.getByRole('button', { name: /^Shirt, .+, actions$/ }).click();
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
    // 44 px buttons + v2's DialogFooter rule (1 px border, 16 px pt-4); a wrapped label still adds ~20 px.
    maxHeight: { 360: 61, 1280: 61 },
    open: openRefund,
    row: (page) => page.getByTestId('refund-cancel').locator('..'),
  },
  {
    name: 'order-detail-footer',
    maxHeight: { 360: 129, 1280: 77 },
    async open(page) {
      await page.goto('/pos/order-detail');
      await page.getByTestId('order-detail-actions').scrollIntoViewIfNeeded();
    },
    row: (page) => page.getByTestId('order-detail-actions'),
  },
  {
    name: 'receipt-footer',
    maxHeight: { 360: 217, 1280: 61 },
    async open(page) {
      await page.goto('/pos/receipt-sheet?open=1');
      // The sheet slides in: measure and shoot only once the footer holds still across two polls.
      const footer = page.getByTestId('receipt-footer');
      await expect(footer).toBeVisible();
      let previous: number | undefined;
      await expect.poll(async () => {
        const y = (await footer.boundingBox())?.y;
        const settled = y !== undefined && y === previous;
        previous = y;
        return settled;
      }).toBe(true);
    },
    row: (page) => page.getByTestId('receipt-footer'),
  },
  {
    name: 'open-register',
    lg: true,
    maxHeight: { 360: 56, 1280: 56 },
    async open(page) {
      await page.goto('/pos/register/open');
    },
    row: (page) => page.getByTestId('open-register-button'),
  },
  {
    name: 'movement-confirm',
    lg: true,
    maxHeight: { 360: 56, 1280: 56 },
    async open(page) {
      await page.goto('/pos/register/movement');
      await page.getByTestId('open-paid-out').click();
      await expect(page.getByTestId('movement-confirm')).toBeVisible();
      await settled(page.getByTestId('movement-confirm'));
    },
    row: (page) => page.getByTestId('movement-confirm'),
  },
  {
    name: 'register-panel-close',
    lg: true,
    maxHeight: { 360: 56, 1280: 56 },
    async open(page) {
      await page.goto('/pos/register/panel?dialog=1');
      await settled(page.getByTestId('register-panel'));
    },
    row: (page) => page.getByTestId('register-panel-close'),
  },
  {
    name: 'closure-footer',
    lg: true,
    maxHeight: { 360: 73, 1280: 73 },
    async open(page) {
      await page.goto('/pos/register/closure?presentation=side');
      await settled(page.getByTestId('closure-footer'));
    },
    row: (page) => page.getByTestId('closure-footer'),
  },
  {
    name: 'cart-pay',
    lg: true,
    maxHeight: { 360: 56, 1280: 56 },
    async open(page) {
      await page.goto('/pos/cart-panel');
    },
    row: (page) => page.getByTestId('cart-footer'),
  },
];

for (const size of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  const { width, height } = size;
  for (const { name, open, row, maxLines = 1, maxHeight } of rows) {
    test(`(fit) ${name} at ${width}x${height}: ${maxLines === 1 ? 'every label on one line' : `labels on ${maxLines} lines at most`}, none cut off, every button inside the row, row no taller than its pin`, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, width);
      const target = row(page);
      await expect(target).toBeVisible();
      await page.screenshot({
        path: parityShot(`docs/v2-parity/screens/tallyui/button-text/${name}-${width}.png`),
      });

      const { rowRect, rowHeight, boxes, leaves } = await target.evaluate((row) => {
        const buttons = Array.from(row.querySelectorAll('[role="button"]'));
        if (row.matches('[role="button"]')) buttons.unshift(row);
        const rect = (element: Element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          return { left, right, top, bottom };
        };
        const boxes = buttons.map((button) => ({
          button: button.closest('[data-testid]')?.getAttribute('data-testid'),
          text: (button.textContent ?? '').trim(),
          ...rect(button),
        }));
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
        return { rowRect: rect(row), rowHeight: row.getBoundingClientRect().height, boxes, leaves };
      });
      console.log('ROWFIT ' + JSON.stringify({ row: name, width, height: Math.round(rowHeight) }));
      expect(Math.round(rowHeight), `${name} row height`).toBeLessThanOrEqual(maxHeight[width as 360 | 1280] + 1);
      expect(boxes.length).toBeGreaterThan(0);
      for (const box of boxes) {
        // Labels never wrap, so a long one widens its button and pushes its neighbours out of the row.
        const message = `${box.button} "${box.text}" inside ${name} row`;
        expect(box.left, message).toBeGreaterThanOrEqual(rowRect.left - 1);
        expect(box.right, message).toBeLessThanOrEqual(rowRect.right + 1);
        expect(box.top, message).toBeGreaterThanOrEqual(rowRect.top - 1);
        expect(box.bottom, message).toBeLessThanOrEqual(rowRect.bottom + 1);
      }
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
    const fontSize = await page.getByTestId('count-cancel').evaluate(labelSize);
    expect(Math.round(parseFloat(fontSize))).toBe(16);
    await openRefund(page);
    expect(await page.getByTestId('refund-cancel').evaluate(labelSize)).toBe('14px');
  });

  for (const { name, open, row } of rows.filter(({ lg }) => lg)) {
    test(`(lg) ${name} at ${width}x${height}: every Button is 56 px tall with a 16 px label`, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, width);
      const target = row(page);
      await expect(target).toBeVisible();
      const sizes = await target.evaluate((row) => {
        const buttons = Array.from(row.querySelectorAll('[role="button"]'));
        if (row.matches('[role="button"]')) buttons.unshift(row);
        return buttons.map((button) => {
          const leaf = Array.from(button.querySelectorAll('*')).find(
            (child) => child.childElementCount === 0 && (child.textContent ?? '').trim() !== '',
          );
          return {
            id: button.getAttribute('data-testid'),
            height: Math.round((button as HTMLElement).offsetHeight),
            fontSize: leaf && Math.round(parseFloat(getComputedStyle(leaf).fontSize)),
          };
        });
      });
      expect(sizes.length).toBeGreaterThan(0);
      for (const button of sizes) {
        expect(button.height, `${button.id} height`).toBe(56);
        expect(button.fontSize, `${button.id} label size`).toBe(16);
      }
    });
  }
}
