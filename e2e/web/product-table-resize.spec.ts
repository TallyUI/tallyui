import { expect, test, type Locator, type Page } from '@playwright/test';

const nameHead = (page: Page) => page.getByTestId('product-table-head-name');
// Price is the last flexible column. The fixed open column follows it.
const lastHead = (page: Page) => page.getByTestId('product-table-head-price');
const handle = (page: Page) => page.getByTestId('product-table-resize-name');
const width = async (head: Locator) => (await head.boundingBox())!.width;
const near = async (head: Locator, expected: number) =>
  expect.poll(async () => Math.abs(await width(head) - expected)).toBeLessThanOrEqual(3);

async function cellUnder(page: Page, head: Locator): Promise<Locator> {
  const testId = await head.getAttribute('data-testid');
  const index = await page.getByRole('columnheader').evaluateAll((heads, id) =>
    heads.findIndex((column) => column.getAttribute('data-testid') === id), testId);
  expect(index).toBeGreaterThanOrEqual(0);
  return page.locator('[data-testid^="product-row-"]').first().getByRole('cell').nth(index);
}

async function drag(page: Page, distance: number) {
  const box = (await handle(page).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + distance, y, { steps: 10 });
  await page.mouse.up();
}

let errors: string[] = [];
test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/products-screen');
  await expect(page.getByTestId('products-showing')).toBeVisible();
  await expect(handle(page)).toHaveAttribute('aria-valuenow', /\d+/);
});
test.afterEach(() => { expect(errors).toEqual([]); });

test('E1: only the last column gives up width, without sorting', async ({ page }) => {
  const name = nameHead(page), last = lastHead(page);
  const start = await width(name), end = await width(last);
  const sort = await name.getAttribute('aria-sort');
  await drag(page, 80);
  await near(name, start + 80);
  await near(await cellUnder(page, name), start + 80);
  await near(last, end - 80);
  expect(await name.getAttribute('aria-sort')).toBe(sort);
});

test('E2: the dragged column stops at 64 px', async ({ page }) => {
  await drag(page, -1000);
  await near(nameHead(page), 64);
});

test('E3: ArrowRight widens the focused column by 16 px', async ({ page }) => {
  const start = await width(nameHead(page));
  await handle(page).focus();
  await page.keyboard.press('ArrowRight');
  await near(nameHead(page), start + 16);
});

test('E4: reload restores the initial width', async ({ page }) => {
  const start = await width(nameHead(page));
  await drag(page, 80);
  await near(nameHead(page), start + 80);
  await page.reload();
  await expect(page.getByTestId('products-showing')).toBeVisible();
  await near(nameHead(page), start);
});

test('E5: the last head has no resize handle', async ({ page }) => {
  const id = (await lastHead(page).getAttribute('data-testid'))!.slice('product-table-head-'.length);
  await expect(page.getByTestId('product-table-resize-' + id)).toHaveCount(0);
});

test('E6: the last head keeps its minimum and fits when the viewport narrows', async ({ page }) => {
  await drag(page, 600);
  const name = nameHead(page);
  const before = await width(name);
  await page.setViewportSize({ width: 1000, height: 800 });
  const last = lastHead(page);
  await expect.poll(() => width(last)).toBeGreaterThanOrEqual(61);
  const box = (await last.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(1001);
  const cell = await cellUnder(page, name);
  await expect.poll(async () => Math.abs(await width(name) - await width(cell))).toBeLessThanOrEqual(3);
  await page.setViewportSize({ width: 1280, height: 800 });
  await near(name, before);
});
