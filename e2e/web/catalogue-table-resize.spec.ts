import { expect, test, type Locator, type Page } from '@playwright/test';

const nameHead = (page: Page) => page.getByTestId('product-table-head-name');
const handle = (page: Page) => page.getByTestId('product-table-resize-name');
const width = async (node: Locator) => (await node.boundingBox())!.width;
const near = async (node: Locator, expected: number, tolerance = 3) =>
  expect.poll(async () => Math.abs(await width(node) - expected)).toBeLessThanOrEqual(tolerance);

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
  await page.goto('/pos/product-table');
  await expect(page.getByTestId('product-table-screen')).toBeVisible();
  await expect(handle(page)).toHaveAttribute('aria-valuenow', /\d+/);
});
test.afterEach(() => { expect(errors).toEqual([]); });

test('E1: dragging Name widens its head and first row cell without sorting', async ({ page }) => {
  const name = nameHead(page);
  const cell = page.getByTestId(/^product-row-\w+$/).first().getByRole('cell').nth(1);
  const start = await width(name);
  const sort = await name.getAttribute('aria-sort');
  await drag(page, 40);
  await near(name, start + 40);
  await near(cell, start + 40);
  expect(await name.getAttribute('aria-sort')).toBe(sort);
});

test('E2: the thumbnail and add headers keep their widths', async ({ page }) => {
  const image = page.getByRole('columnheader', { name: 'Image' });
  const actions = page.getByRole('columnheader', { name: 'Actions' });
  const imageWidth = await width(image), actionsWidth = await width(actions), start = await width(nameHead(page));
  await drag(page, 40);
  await near(nameHead(page), start + 40);
  await near(image, imageWidth, 1);
  await near(actions, actionsWidth, 1);
});

test('E3: ArrowRight widens the focused column by 16 px', async ({ page }) => {
  const start = await width(nameHead(page));
  await handle(page).focus();
  await page.keyboard.press('ArrowRight');
  await near(nameHead(page), start + 16);
});

test('E4: the row add button still adds to the cart after a resize', async ({ page }) => {
  const start = await width(nameHead(page));
  await drag(page, 40);
  await near(nameHead(page), start + 40);
  await page.getByTestId('product-row-add-shirt').click();
  await expect(page.getByTestId('product-table-cart').getByRole('button', { name: 'Edit quantity of Shirt' })).toBeVisible();
});
