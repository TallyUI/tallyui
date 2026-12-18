import { expect, test, type Locator, type Page } from '@playwright/test';

// useStoreOrderColumns' default set: status is the first column, total the last flexible one.
const statusHead = (page: Page) => page.getByTestId('order-table-head-status');
const lastHead = (page: Page) => page.getByTestId('order-table-head-total');
const handle = (page: Page) => page.getByTestId('order-table-resize-status');
const width = async (head: Locator) => (await head.boundingBox())!.width;
const near = async (head: Locator, expected: number) =>
  expect.poll(async () => Math.abs(await width(head) - expected)).toBeLessThanOrEqual(3);

async function cellUnder(page: Page, head: Locator): Promise<Locator> {
  const testId = await head.getAttribute('data-testid');
  const index = await page.getByRole('columnheader').evaluateAll((heads, id) =>
    heads.findIndex((column) => column.getAttribute('data-testid') === id), testId);
  expect(index).toBeGreaterThanOrEqual(0);
  return page.getByTestId(/^order-table-row-/).first().getByRole('cell').nth(index);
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
  await page.goto('/pos/order-table');
  await expect(page.getByTestId(/^order-table-row-/)).toHaveCount(8);
  await expect(handle(page)).toHaveAttribute('aria-valuenow', /\d+/);
});
test.afterEach(() => { expect(errors).toEqual([]); });

// 40 px: with the demo's eight columns at 1280 px, Total has about 65 px above its minimum.
test('E1: only the last flexible column gives up width, without sorting', async ({ page }) => {
  const status = statusHead(page), last = lastHead(page);
  const middle = page.getByTestId('order-table-head-customer');
  const start = await width(status), end = await width(last), between = await width(middle);
  await drag(page, 40);
  await near(status, start + 40);
  await near(await cellUnder(page, status), start + 40);
  await near(last, end - 40);
  await near(middle, between);
  await expect(page.getByTestId('order-table-sort-date_created-desc')).toBeVisible();
  await expect(page.getByTestId(/^order-table-sort-status-/)).toHaveCount(0);
});

test('E2: the dragged column stops at 64 px', async ({ page }) => {
  await drag(page, -1000);
  await near(statusHead(page), 64);
});

test('E3: ArrowRight widens the focused column by 16 px', async ({ page }) => {
  const start = await width(statusHead(page));
  await handle(page).focus();
  await page.keyboard.press('ArrowRight');
  await near(statusHead(page), start + 16);
});

test('E4: reload restores the initial width', async ({ page }) => {
  const start = await width(statusHead(page));
  await drag(page, 40);
  await near(statusHead(page), start + 40);
  await page.reload();
  await expect(page.getByTestId(/^order-table-row-/)).toHaveCount(8);
  await near(statusHead(page), start);
});

test('E5: the last flexible head and the Actions head have no resize handle', async ({ page }) => {
  await expect(page.getByTestId('order-table-resize-total')).toHaveCount(0);
  const actions = page.getByRole('columnheader', { name: 'Actions' });
  await expect(actions).toHaveCount(1);
  await expect(actions.getByRole('separator')).toHaveCount(0);
  // The demo's eight columns: every one but Total, the last flexible one, has a handle.
  await expect(page.getByRole('separator')).toHaveCount(7);
});

test('E6: the last flexible head keeps its minimum and fits when the viewport narrows', async ({ page }) => {
  await drag(page, 600);
  const status = statusHead(page);
  const before = await width(status);
  await page.setViewportSize({ width: 1000, height: 800 });
  const last = lastHead(page);
  await expect.poll(() => width(last)).toBeGreaterThanOrEqual(61);
  const box = (await last.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(1001);
  const cell = await cellUnder(page, status);
  await expect.poll(async () => Math.abs(await width(status) - await width(cell))).toBeLessThanOrEqual(3);
  await page.setViewportSize({ width: 1280, height: 800 });
  await near(status, before);
});

test('E7: the bar is invisible at rest and shows on hover', async ({ page }) => {
  const bar = page.getByTestId('order-table-resize-status-bar');
  await expect.poll(() => bar.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await handle(page).hover();
  await expect.poll(() => bar.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
});

test('E8: after a mouse drag the bar hides once the pointer leaves, and a key press shows it', async ({ page }) => {
  const bar = page.getByTestId('order-table-resize-status-bar');
  await drag(page, 20);
  await expect(handle(page)).toBeFocused();
  await page.mouse.move(640, 700);
  await expect.poll(() => bar.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => bar.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
});
