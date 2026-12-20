import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { parityShot } from './parity-shot';

const DIR = 'docs/v2-parity/screens/tallyui/customers';
const ROWS = '[data-testid^="customers-list-row-"]';
let errors: string[] = [];
/** The demo's customer total, counted from its ROWS table (one `['First', 'Last', …]` entry per customer). */
const DEMO = readFileSync('apps/demo/app/pos/customers.tsx', 'utf8');
const TOTAL = (DEMO.slice(DEMO.indexOf('const ROWS'), DEMO.indexOf('];', DEMO.indexOf('const ROWS'))).match(/\['/g) ?? []).length;

// At 1280 wide the list is v2's table. It starts 69 px down, inside the card; the count caption sits under the card.
// Its head and first ten rows are 1047 px tall. The list loads its next page at once while the rows come within a tenth of
// its height of filling it (#1881): from 1066 high (a 952 px list) page 2 loads at once. Before its first layout the list
// goes by the window's width, so at 1280 the first frame is already the table. At 640 the list is 526 px: the table
// overflows it by 521 px, more than 52.6, so 10, 20, 25 come by scrolling.
// customers-fill.spec.ts covers the rows-fit case at 1300.
test.use({ viewport: { width: 1280, height: 640 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/customers');
  await expect(page.locator(ROWS)).toHaveCount(10);
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function shoot(page: Page, name: string) {
  await page.screenshot({ path: parityShot(`${DIR}/${name}-light.jpg`), type: 'jpeg', quality: 70 });
}

const field = (page: Page, placeholder: string) => page.getByTestId('customers-editor-dialog').getByPlaceholder(placeholder, { exact: true });

async function scrollToEnd(page: Page) {
  await page.getByTestId('customers-list-scroll').hover();
  await page.mouse.wheel(0, 5000);
}

test.describe('Navigation at 1280x800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('(W1) the rail marks customers current and links back to the POS index', async ({ page }) => {
    const rail = page.getByTestId('nav-rail');
    await expect(rail).toBeVisible();
    await expect(rail.getByTestId('nav-item-customers')).toHaveAttribute('aria-current', 'page');
    const ids = await rail
      .locator('[data-testid^="nav-item-"]:not([data-testid$="-badge"])')
      .evaluateAll((items) => items.map((item) => item.getAttribute('data-testid')));
    expect(ids).toEqual([
      'nav-item-pos', 'nav-item-products', 'nav-item-orders',
      'nav-item-customers', 'nav-item-reports', 'nav-item-settings',
    ]);
    await rail.getByTestId('nav-item-pos').click();
    await expect(page).toHaveURL((url) => url.pathname === '/pos');
    await expect(page.getByRole('link', { name: 'Customers screen' })).toBeVisible();
  });
});

test.describe('Navigation at 360x640', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test('(W2) the menu at the top opens the drawer with a link back to the POS index', async ({ page }) => {
    await expect(page.getByTestId('nav-rail')).toHaveCount(0);
    const menu = page.getByTestId('register-bar-menu');
    await expect(menu).toBeVisible();
    await expect(menu).toBeInViewport({ ratio: 1 });
    const box = (await menu.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(48);
    await menu.click();
    const panel = page.getByTestId('nav-drawer-panel');
    await expect(panel).toBeVisible();
    await panel.getByTestId('nav-item-pos').click();
    await expect(page).toHaveURL((url) => url.pathname === '/pos');
    await expect(page.getByRole('link', { name: 'Customers screen' })).toBeVisible();
  });
});

test('(u1) the list shows 10 rows, then 20 and 25 as it scrolls to its end', async ({ page }) => {
  const scroll = page.getByTestId('customers-list-scroll');
  expect(await scroll.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await shoot(page, 'tallyui-customers');
  await scrollToEnd(page);
  await expect(page.locator(ROWS)).toHaveCount(20);
  await scrollToEnd(page);
  await expect(page.locator(ROWS)).toHaveCount(25);
});

test('(E3) the rows sit in a bordered, rounded card in line with the search row, and "Showing 10 of N" sits under it', async ({ page }) => {
  expect(TOTAL).toBe(25);
  const card = page.getByTestId('customers-list-card');
  const style = await card.evaluate((el) => { const css = getComputedStyle(el); return [css.borderTopWidth, css.borderTopLeftRadius]; });
  expect(style).toEqual(['1px', '8px']);
  // The search row's padding sets both card gutters. The card's left edge meets the search field's bordered frame.
  const box = (await card.boundingBox())!;
  const search = (await page.getByTestId('customers-list-search').locator('..').boundingBox())!;
  const root = (await page.getByTestId('customers-list').boundingBox())!;
  // v2's 12 px page gutter, from the rail's right edge, where the list starts.
  expect(Math.abs(search.x - root.x - 12)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.x - root.x - 12)).toBeLessThanOrEqual(1);
  expect(Math.abs((root.x + root.width) - (box.x + box.width) - 12)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.x - search.x)).toBeLessThanOrEqual(1);
  expect(Math.abs((page.viewportSize()!.width - (box.x + box.width)) - (box.x - root.x))).toBeLessThanOrEqual(1);
  const rail = (await page.getByTestId('nav-rail').boundingBox())!;
  expect(Math.abs(root.x - (rail.x + rail.width))).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y - (search.y + search.height) - 12)).toBeLessThanOrEqual(1);
  const firstName = (await page.getByRole('columnheader', { name: 'First Name' }).boundingBox())!;
  // The avatar column takes one of eight shares after the borders, the 56 px open column and the six columns' padding.
  const expected = 1 + 24 + (box.width - 2 - 56 - 6 * 24) / 8;
  expect(Math.abs(firstName.x - box.x - expected)).toBeLessThanOrEqual(1);
  // The avatar column's head is as wide as its cells, so First Name stays over the first row's First Name cell.
  const firstNameCell = (await page.locator(ROWS).first().locator('[role="cell"]').nth(1).boundingBox())!;
  expect(Math.abs(firstName.x - firstNameCell.x)).toBeLessThanOrEqual(1);
  const cell = page.locator(ROWS).first().locator('[role="cell"]').first();
  const avatar = (await cell.locator(':scope > :first-child').boundingBox())!;
  expect(avatar.x - box.x).toBeGreaterThanOrEqual(11);
  expect(avatar.x - box.x).toBeLessThanOrEqual(15);
  const count = page.getByTestId('customers-list-count');
  await expect(count).toBeVisible();
  await expect(count).toHaveText(`Showing 10 of ${TOTAL}`);
  expect((await count.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height);
  const caption = (await page.getByTestId('customers-list-caption').boundingBox())!;
  expect(Math.abs(caption.y - (box.y + box.height) - 8)).toBeLessThanOrEqual(1);
  expect(await page.getByTestId('customers-list-caption').evaluate((el) => getComputedStyle(el).paddingBottom)).toBe('12px');
  const countBox = (await count.boundingBox())!;
  expect(countBox.y + countBox.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  const sync = page.getByTestId('customers-list-sync');
  await expect(sync).toBeVisible();
  await expect(sync).toHaveAccessibleName('Press to sync, long press for more options');
  const syncBox = (await sync.boundingBox())!;
  expect(syncBox.x).toBeGreaterThanOrEqual(countBox.x + countBox.width);
  expect(Math.abs(syncBox.y + syncBox.height / 2 - (countBox.y + countBox.height / 2))).toBeLessThanOrEqual(3);
});

test('(E-SYNC) a right-click on sync opens Sync and Clear and Refresh; Clear and Refresh empties the search', async ({ page }) => {
  const search = page.getByTestId('customers-list-search');
  await search.fill('zz');
  await expect(page.getByTestId('customers-list-no-results')).toBeVisible();
  await page.getByTestId('customers-list-sync').click({ button: 'right' });
  const menu = page.getByTestId('customers-list-sync-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toContainText('Sync');
  await expect(menu).toContainText('Clear and Refresh');
  await page.getByTestId('customers-list-sync-menu-clear').click();
  await expect(search).toHaveValue('');
  await expect(page.getByTestId('customers-list-count')).toHaveText(`Showing 10 of ${TOTAL}`);
});

test('(E-SYNC-KEY) from the keyboard, Shift+F10 on sync opens its menu, the arrows walk it and Escape returns to sync', async ({ page }) => {
  const sync = page.getByTestId('customers-list-sync');
  const menu = page.getByTestId('customers-list-sync-menu');
  await sync.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await expect(menu).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('customers-list-sync-menu-sync')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('customers-list-sync-menu-clear')).toBeFocused();
  await shoot(page, 'sync-menu-keyboard');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(sync).toBeFocused();
  await page.keyboard.press('ContextMenu');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('(E-SYNC-GAP) each sync menu item keeps 8 px between its icon and its label', async ({ page }) => {
  await page.getByTestId('customers-list-sync').click({ button: 'right' });
  await expect(page.getByTestId('customers-list-sync-menu')).toBeVisible();
  for (const [id, label] of [['sync', 'Sync'], ['clear', 'Clear and Refresh']]) {
    const item = page.getByTestId(`customers-list-sync-menu-${id}`);
    await expect.poll(async () => {
      const icon = await item.locator('svg').boundingBox();
      const text = await item.getByText(label, { exact: true }).boundingBox();
      return icon && text ? Math.abs(icon.x + icon.width + 8 - text.x) : null;
    }).toBeLessThanOrEqual(1);
  }
});

test('(E-SYNC-ABOVE) at 1280x800 the sync menu opens above its button, right edges lined up', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const sync = page.getByTestId('customers-list-sync');
  await expect(sync).toBeVisible();
  await sync.click({ button: 'right' });
  const menu = page.getByTestId('customers-list-sync-menu');
  await expect(menu).toBeVisible();
  const syncBox = (await sync.boundingBox())!;
  // The dropdown's first frame can sit unpositioned at (0, 0); wait for align="end" to line its right edge up with the button's.
  await expect.poll(async () => {
    const box = await menu.boundingBox();
    return box ? Math.round(box.x + box.width) : null;
  }).toBe(Math.round(syncBox.x + syncBox.width));
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(syncBox.y);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await sync.click();
  await expect(menu).toHaveCount(0);
});

test("(E-S1) at 1280 the search field is a searchbox at most 640 wide, and Add sits right of it on its row, as v2's ManagementBar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const searchbox = page.getByRole('searchbox', { name: 'Search customers' });
  await expect(searchbox).toBeVisible();
  // v2's field is about 640 wide at 1280; the bordered frame is the searchbox's parent, its 1 px border on each side.
  const frame = (await searchbox.locator('..').boundingBox())!;
  expect(frame.width).toBeLessThanOrEqual(640 + 2);
  // The floor pins the field's flex-1: without it the field shrinks to its content, about 200 wide.
  expect(frame.width).toBeGreaterThanOrEqual(640 - 2);
  const add = (await page.getByTestId('customers-add').boundingBox())!;
  expect(Math.abs((add.y + add.height / 2) - (frame.y + frame.height / 2))).toBeLessThanOrEqual(4);
  expect(add.x).toBeGreaterThanOrEqual(frame.x + frame.width);
  expect(page.viewportSize()!.width - (add.x + add.width)).toBeLessThanOrEqual(24);
});

test('(E-H1) no header bar: neither the root "pos" bar nor a "Customers" title draws, as v2', async ({ page }) => {
  await expect(page.getByText('pos', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Customers', { exact: true })).toHaveCount(0);
  const frame = (await page.getByRole('searchbox', { name: 'Search customers' }).locator('..').boundingBox())!;
  expect(frame.y).toBeLessThan(24);
});

test('(E4) after scrolling loads the next page, the caption reads "Showing 20 of N"', async ({ page }) => {
  await scrollToEnd(page);
  await expect(page.locator(ROWS)).toHaveCount(20);
  await expect(page.getByTestId('customers-list-count')).toHaveText(`Showing 20 of ${TOTAL}`);
});

test('(E1) at 1280 wide the list is a table: a head, and the whole billing address on several lines', async ({ page }) => {
  await expect(page.getByTestId('customers-list-head')).toBeVisible();
  const address = page.locator('[data-testid^="customers-list-address-"]').first();
  expect(await address.evaluate((el) => el.children.length)).toBeGreaterThanOrEqual(3);
});

test('(E1b) a cold load at 1280 draws the head with the first rows', async ({ page }) => {
  await page.addInitScript((rowSelector) => {
    const state = window as unknown as { __sawRowsWithoutHead?: boolean };
    new MutationObserver(() => {
      if (document.querySelector(rowSelector) && !document.querySelector('[role="columnheader"]')) state.__sawRowsWithoutHead = true;
    }).observe(document, { subtree: true, childList: true });
  }, ROWS);
  await page.goto('/pos/customers');
  await expect(page.locator(ROWS)).toHaveCount(10);
  await expect(page.getByTestId('customers-list-head')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __sawRowsWithoutHead?: boolean }).__sawRowsWithoutHead)).toBeFalsy();
});

test('(E-D1) Date created reads v2 day labels: Today, Yesterday, else a short weekday, day and month', async ({ page }) => {
  await expect(page.getByTestId('customers-list-created-eve-carter')).toHaveText('Today');
  await expect(page.getByTestId('customers-list-created-dan-bishop')).toHaveText('Yesterday');
  await expect(page.getByTestId('customers-list-created-ada-abbott')).toHaveText('Fri 21 Aug');
  await expect(page.getByTestId('customers-list-created-ben-archer')).toHaveText('Mon 14 Sep');
  const cell = (await page.getByTestId('customers-list-created-dan-bishop').boundingBox())!;
  expect(cell.height).toBeLessThanOrEqual(24);
});

test.describe('phone 360', () => {
  // At 640 high the first ten rows overflow the list by 55 px, and page 2 loads at once at 51.5 or less (#1881). 560 keeps clear of that.
  test.use({ viewport: { width: 360, height: 560 } });

  test('(E-PH) at 360 the list runs edge to edge, the search 8 px in, as v2', async ({ page }) => {
    const card = page.getByTestId('customers-list-card');
    const box = (await card.boundingBox())!;
    expect(Math.abs(box.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - 360)).toBeLessThanOrEqual(1);
    await expect(card).toHaveCSS('border-left-width', '0px');
    await expect(card).toHaveCSS('border-top-left-radius', '0px');
    await expect(card).toHaveCSS('border-top-width', '1px');
    const search = (await page.getByTestId('customers-list-search').locator('..').boundingBox())!;
    expect(Math.abs(search.x - 8)).toBeLessThanOrEqual(1);
    const button = page.getByTestId('customers-add');
    await expect(button).toBeVisible();
    const add = (await button.boundingBox())!;
    expect(add.x + add.width).toBeLessThanOrEqual(360);
    expect(Math.abs((add.y + add.height / 2) - (search.y + search.height / 2))).toBeLessThanOrEqual(4);
    const caption = page.getByTestId('customers-list-caption');
    const captionBox = (await caption.boundingBox())!;
    expect(Math.abs(captionBox.y - (box.y + box.height) - 8)).toBeLessThanOrEqual(1);
    await expect(caption).toHaveCSS('padding-top', '0px');
    await expect(caption).toHaveCSS('padding-left', '16px');
    await expect(caption).toHaveCSS('padding-bottom', '16px');
  });
});

test.describe('narrow', () => {
  // At 640 high the first ten rows overflow the list by 55 px, and page 2 loads at once at 51.5 or less (#1881). 560 keeps clear of that.
  test.use({ viewport: { width: 600, height: 560 } });
  test('(E2) at 600 wide the list keeps its rows and draws no table head', async ({ page }) => {
    await expect(page.getByTestId('customers-list-head')).toHaveCount(0);
    await expect(page.locator(ROWS)).toHaveCount(10);
  });

  // v2 row.tsx caps the trailing location at max-w-1/3. On web RN-web's one-line Text sets max-width 100% above the
  // class, so a long location took 396 of the row's 558 px until the third went inline too.
  test('(E2b) at 600 wide a long location takes at most a third of its row and ellipsizes', async ({ page }) => {
    const row = page.locator(ROWS).first();
    const location = row.locator('> div').nth(2);
    await location.evaluate((node) => { node.textContent = 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch, GB'; });
    const m = await location.evaluate((node) => {
      const parent = node.parentElement!;
      const css = getComputedStyle(parent);
      return { maxWidth: getComputedStyle(node).maxWidth, width: node.getBoundingClientRect().width, scrollWidth: node.scrollWidth, clientWidth: node.clientWidth,
        rowContent: parent.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) };
    });
    console.log(`(E2b) location ${m.width} px max ${m.maxWidth} of row content ${m.rowContent} px (scroll ${m.scrollWidth} > client ${m.clientWidth})`);
    expect(m.width).toBeLessThanOrEqual(m.rowContent / 3 + 1);
    expect(m.scrollWidth).toBeGreaterThan(m.clientWidth);
  });
});

test('(u2) after paging to 20, part of an email leaves one row; clearing it goes back to the first page of 10', async ({ page }) => {
  await scrollToEnd(page);
  await expect(page.locator(ROWS)).toHaveCount(20);
  const search = page.getByTestId('customers-list-search');
  await search.fill('mia.irv');
  await expect(page.locator(ROWS)).toHaveCount(1);
  await expect(page.getByTestId('customers-list-row-mia-irving')).toBeVisible();
  await search.fill('');
  await expect(page.locator(ROWS)).toHaveCount(10);
});

test('(u3) Add saves a new customer, found by searching its name', async ({ page }) => {
  await page.getByTestId('customers-add').click();
  const dialog = page.getByTestId('customers-editor-dialog');
  await expect(dialog).toContainText('Add customer');
  await field(page, 'First name').fill('Nina');
  await field(page, 'Last name').fill('Newman');
  await field(page, 'email@example.com').fill('nina.newman@example.com');
  await shoot(page, 'tallyui-customer-add');
  await page.getByTestId('customer-editor-save').click();
  await expect(dialog).toHaveCount(0);
  await page.getByTestId('customers-list-search').fill('newman');
  await expect(page.locator(ROWS)).toHaveCount(1);
  await expect(page.locator(ROWS).first()).toHaveAttribute('data-testid', 'customers-list-row-new-1');
  await expect(page.locator(ROWS).first()).toContainText('Nina Newman');
});

test('(S1) the list opens sorted by last name with an up chevron; Enter on Last Name sorts Z to A and Tab then Space sorts by email', async ({ page }) => {
  await expect(page.getByTestId('customers-list-sort-last_name-asc')).toBeVisible();
  await expect(page.locator(ROWS).first()).toHaveAttribute('data-testid', 'customers-list-row-ada-abbott');
  const lastName = page.getByRole('button', { name: 'Sort by Last Name' });
  await lastName.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('customers-list-sort-last_name-desc')).toBeVisible();
  await expect(page.locator(ROWS).first()).toHaveAttribute('data-testid', 'customers-list-row-yusuf-walsh');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Sort by Email' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('customers-list-sort-email-asc')).toBeVisible();
  await expect(page.getByTestId('customers-list-sort-last_name-desc')).toHaveCount(0);
  await expect(page.locator(ROWS).first()).toHaveAttribute('data-testid', 'customers-list-row-ada-abbott');
});

test('(u4) Edit shows email, both addresses and the tax id, and saves a new last name', async ({ page }) => {
  // At 640 the Edit dialog cuts off after the billing summary, so the shot is taken at 720 as before #1881.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByTestId('customers-list-row-dan-bishop').click();
  const dialog = page.getByTestId('customers-editor-dialog');
  await expect(dialog).toContainText('Edit customer');
  await expect(field(page, 'email@example.com')).toHaveValue('dan.bishop@example.com');
  await expect(page.getByTestId('customer-editor-form-addresses-billing-summary')).toHaveText('9 Kiln Row, Bristol, BS1 5TR, GB');
  await expect(page.getByTestId('customer-editor-form-addresses-shipping-fields-address1')).toHaveValue('Unit 3, Feeder Road');
  await expect(page.getByTestId('customer-editor-form-tax-ids-0-value')).toHaveValue('GB123456789');
  await shoot(page, 'tallyui-customer-edit');
  await field(page, 'Last name').fill('Bishop-Wright');
  await page.getByTestId('customer-editor-save').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('customers-list-row-dan-bishop')).toContainText('Dan Bishop-Wright');
});

test('(u5) Cancel after an edit leaves the row unchanged', async ({ page }) => {
  await page.getByTestId('customers-list-row-ada-abbott').click();
  await field(page, 'Last name').fill('Zed');
  await page.getByTestId('customer-editor-cancel').click();
  await expect(page.getByTestId('customers-editor-dialog')).toHaveCount(0);
  await expect(page.getByTestId('customers-list-row-ada-abbott')).toContainText('Ada Abbott');
  await page.getByTestId('customers-list-row-ada-abbott').click();
  await expect(field(page, 'Last name')).toHaveValue('Abbott');
});

test('(u6) Save in Edit stores a changed tax id and keeps both addresses', async ({ page }) => {
  const dialog = page.getByTestId('customers-editor-dialog');
  const taxId = page.getByTestId('customer-editor-form-tax-ids-0-value');
  await page.getByTestId('customers-list-row-dan-bishop').click();
  await taxId.fill('GB111222333');
  await page.getByTestId('customer-editor-save').click();
  await expect(dialog).toHaveCount(0);
  await page.getByTestId('customers-list-row-dan-bishop').click();
  await expect(taxId).toHaveValue('GB111222333');
  await expect(page.getByTestId('customer-editor-form-addresses-shipping-fields-address1')).toHaveValue('Unit 3, Feeder Road');
  await expect(page.getByTestId('customer-editor-form-addresses-billing-summary')).toHaveText('9 Kiln Row, Bristol, BS1 5TR, GB');
});

test.describe('dark', () => {
  test.use({ colorScheme: 'dark' });
  test('(u7) dark shots come from a page loaded in dark: the list, Add filled in and Edit for Dan Bishop', async ({ page }) => {
    const dark = (name: string) => page.screenshot({ path: parityShot(`${DIR}/${name}-dark.jpg`), type: 'jpeg', quality: 70 });
    // The dialog fade is not a Web Animation, so getAnimations() is empty while it runs; wait it out instead.
    const settled = () => page.waitForTimeout(400);
    await dark('tallyui-customers');
    await page.getByTestId('customers-add').click();
    await field(page, 'First name').fill('Nina');
    await field(page, 'Last name').fill('Newman');
    await field(page, 'email@example.com').fill('nina.newman@example.com');
    await settled();
    await dark('tallyui-customer-add');
    await page.getByTestId('customer-editor-cancel').click();
    await expect(page.getByTestId('customers-editor-dialog')).toHaveCount(0);
    // At 640 the Edit dialog cuts off after the billing summary, so the shot is taken at 720 as before #1881.
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByTestId('customers-list-row-dan-bishop').click();
    await expect(page.getByTestId('customer-editor-form-tax-ids-0-value')).toHaveValue('GB123456789');
    await settled();
    await dark('tallyui-customer-edit');
  });
});
