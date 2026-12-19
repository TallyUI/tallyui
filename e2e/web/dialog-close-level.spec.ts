import { test, expect, type Page } from '@playwright/test';

// v2's dialog chrome (receipt.jpg): the close X and the title share a centre line on every sheet, whatever its side or padding.
const SIZES = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];

type Case = { name: string; content: string; title: string; prefix?: boolean; open: (page: Page) => Promise<void> };

const CASES: Case[] = [
  { name: 'receipt (right, p-4)', content: 'receipt-dialog', title: 'Receipt', open: async (page) => { await page.goto('/pos/receipt-sheet?open=1'); } },
  {
    name: 'order details',
    content: 'order-note-sheet',
    title: 'Order details',
    open: async (page) => {
      await page.goto('/pos/sale-note');
      await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      await page.getByTestId('cart-foot-more').click();
    },
  },
  { name: 'add fee', content: 'add-fee-dialog', title: 'Add Fee', open: async (page) => { await page.goto('/pos/add-fee'); await page.getByTestId('open-add-fee').click(); } },
  { name: 'add discount', content: 'add-discount-dialog', title: 'Add Discount', open: async (page) => { await page.goto('/pos/add-discount'); await page.getByTestId('open-add-discount').click(); } },
  {
    name: 'scanner advanced',
    content: 'scanner-advanced-content',
    title: 'Connect a scanner directly (advanced)',
    open: async (page) => { await page.goto('/pos/barcode-scanning-settings'); await page.getByTestId('scanner-advanced-trigger').click(); },
  },
  { name: 'customers editor', content: 'customers-editor-dialog', title: 'Add customer', open: async (page) => { await page.goto('/pos/customers'); await page.getByTestId('customers-add').click(); } },
  {
    name: 'product edit',
    content: 'product-edit-sheet',
    title: 'Edit ',
    prefix: true,
    open: async (page) => { await page.goto('/pos/products-edit'); await page.locator('[data-testid^="products-edit-open-"]').first().click(); },
  },
];

/** X centre y minus title centre y, where the title is the first leaf inside the content whose text is the title (or starts with it). */
async function gap(page: Page, c: Case): Promise<number | null> {
  return page.getByTestId(c.content).evaluate((el, { closeId, title, prefix }) => {
    const x = el.querySelector(`[data-testid="${closeId}"]`);
    const leaf = Array.from(el.querySelectorAll('*')).find((n) => n.childElementCount === 0 && (prefix ? (n.textContent ?? '').startsWith(title) : n.textContent === title));
    if (!x || !leaf) return null;
    const xr = x.getBoundingClientRect();
    const tr = leaf.getBoundingClientRect();
    return xr.top + xr.height / 2 - (tr.top + tr.height / 2);
  }, { closeId: `${c.content}-close`, title: c.title, prefix: c.prefix ?? false });
}

for (const size of SIZES) {
  test.describe(`dialog close X level with the title at ${size.width}x${size.height}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ reducedMotion: 'reduce' });
    });

    for (const c of CASES) {
      test(c.name, async ({ page }) => {
        await c.open(page);
        const content = page.getByTestId(c.content);
        await expect(content.getByTestId(`${c.content}-close`)).toBeVisible();
        await expect.poll(async () => {
          const d = await gap(page, c);
          return d === null ? Infinity : Math.abs(d);
        }, { message: `${c.name}: |X centre y - title centre y|` }).toBeLessThanOrEqual(2);
      });
    }
  });
}
