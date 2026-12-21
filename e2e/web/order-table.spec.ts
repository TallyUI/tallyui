import { copyFileSync, existsSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { parityShot, RETAKE_PARITY_SHOTS } from './parity-shot';

const SCREENS = 'docs/v2-parity/screens';
const rows = (page: Page) => page.getByTestId(/^order-table-row-/);
const expectRows = async (page: Page, ids: string[]) => {
  await expect(rows(page)).toHaveCount(ids.length);
  for (const id of ids) await expect(page.getByTestId(`order-table-row-${id}`)).toBeVisible();
};

/** The pill's label Text, found by its own rendered text inside the pill. */
async function label(pill: Locator): Promise<Locator> {
  const text = (await pill.innerText()).trim();
  return pill.getByText(text, { exact: true });
}

const fontSize = (locator: Locator): Promise<number> =>
  locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

test.describe('OrderTable (v2 orders list)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/order-table');
    await expect(rows(page)).toHaveCount(9);
  });

  test('opens sorted by Date Created, newest first', async ({ page }) => {
    await expect(page.getByTestId('order-table-sort-date_created-desc')).toBeVisible();
    await expect(rows(page).first()).toHaveAttribute('data-testid', 'order-table-row-ord_1010');
    await expect(rows(page).last()).toHaveAttribute('data-testid', 'order-table-row-ord_11');
  });

  test('toggles Total ascending then descending', async ({ page }) => {
    const total = page.getByRole('button', { name: 'Sort by Total' });
    await total.click();
    await expect(page.getByTestId('order-table-sort-total-asc')).toBeVisible();
    await expect(page.getByTestId('order-table-sort-date_created-desc')).toHaveCount(0);
    await expect(rows(page).first()).toHaveAttribute('data-testid', 'order-table-row-ord_1007');
    await total.click();
    await expect(page.getByTestId('order-table-sort-total-desc')).toBeVisible();
    await expect(rows(page).first()).toHaveAttribute('data-testid', 'order-table-row-ord_1002');
  });

  test('sorts Order Number naturally: 9 before 10', async ({ page }) => {
    await page.getByRole('button', { name: 'Sort by Order Number' }).click();
    await expect(page.getByTestId('order-table-sort-number-asc')).toBeVisible();
    await expect(rows(page).nth(0)).toHaveAttribute('data-testid', 'order-table-row-ord_9');
    await expect(rows(page).nth(1)).toHaveAttribute('data-testid', 'order-table-row-ord_10');
    await expect(rows(page).nth(1).getByText('10', { exact: true })).toBeVisible();
    await expect(page.getByText('#10', { exact: true })).toHaveCount(0);
  });

  test('heads each day under the date sort, in either direction, and not under Total', async ({ page }) => {
    const before = (first: string, second: string) => page.evaluate(([a, b]) => {
      const [x, y] = [a, b].map((id) => document.querySelector(`[data-testid="${id}"]`)!);
      return Boolean(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING);
    }, [first, second]);
    await expect(page.getByTestId('order-table-day-2026-12-02')).toBeVisible();
    await expect(page.getByTestId('order-table-day-2026-12-01')).toBeVisible();
    expect(await before('order-table-day-2026-12-02', 'order-table-row-ord_1010')).toBe(true);
    const sortBy = (name: string) => page.getByRole('button', { name: `Sort by ${name}` }).click();
    await sortBy('Total');
    await expect(page.getByTestId('order-table-sort-total-asc')).toBeVisible();
    await expect(page.getByTestId(/^order-table-day-/)).toHaveCount(0);
    // From another column, one press sorts Date Created ascending (v2 header.tsx:47-52).
    await sortBy('Date Created');
    await expect(page.getByTestId('order-table-sort-date_created-asc')).toBeVisible();
    await expect(page.getByTestId('order-table-day-2026-12-01')).toBeVisible();
    expect(await before('order-table-day-2026-12-01', 'order-table-row-ord_9')).toBe(true);
  });

  test('opens an order from its chevron', async ({ page }) => {
    await page.getByTestId('order-table-row-ord_1004').getByRole('button', { name: 'Open order' }).click();
    await expect(page.getByTestId('order-table-opened')).toHaveText('ord_1004');
    await expect(page.getByText('Opened', { exact: false })).toHaveCount(0);
    await expect(page.getByText('No order opened')).toHaveCount(0);
  });

  test('(e1) filters by a status chip and clears the filter', async ({ page }) => {
    await page.getByTestId('store-order-status-ord_1009').click();
    await expectRows(page, ['ord_9', 'ord_1001', 'ord_1009', 'ord_11']);
    await expect(page.getByTestId('order-filter-status')).toHaveText('Completed');
    await expect(page.getByTestId('order-table-opened')).toHaveText('');
    await page.getByTestId('order-filter-status-remove').click();
    await expect(page.getByTestId('order-filter-status')).toHaveText('Status');
    await expect(rows(page)).toHaveCount(9);
  });

  test('(e5) payment method and customer pills combine, and Clear all resets', async ({ page }) => {
    await page.getByTestId('order-filter-payment-method').click();
    await page.getByTestId('order-filter-payment-method-pos_card').click();
    await expectRows(page, ['ord_10', 'ord_1002', 'ord_1004', 'ord_1009', 'ord_1010']);
    await page.getByTestId('order-filter-customer').click();
    await page.getByTestId('order-filter-customer-cus_6').click();
    await expectRows(page, ['ord_1009']);
    await expect(page.getByTestId('orders-filter-clear-all')).toBeVisible();
    const dir = `${SCREENS}/tallyui/order-table`;
    await page.screenshot({ path: parityShot(`${dir}/demo-order-table-filtered-light.jpg`), type: 'jpeg' });
    await page.getByTestId('orders-filter-clear-all').click();
    await expect(rows(page)).toHaveCount(9);
    await expect(page.getByTestId('orders-filter-clear-all')).toHaveCount(0);
    await expect(page.getByTestId('order-filter-cashier')).toHaveText('Brenda Walsh');
    await expect(page.getByTestId('order-filter-store')).toHaveText('US Store');
  });

  test('(e6) picking a status from the Status pill filters the rows', async ({ page }) => {
    const status = page.getByTestId('order-filter-status');
    await status.click();
    await page.getByTestId('order-filter-status-on-hold').click();
    await expectRows(page, ['ord_1002']);
    await expect(status).toHaveText('On hold');
    await status.click();
    await page.getByTestId('order-filter-status-pos-open').click();
    await expect(status).toHaveText('POS open');
    await expectRows(page, ['ord_1007']);
  });

  test('(e4) the date range keeps one day, at either end of the data', async ({ page }) => {
    await page.getByTestId('order-filter-date').click();
    await page.getByTestId('order-filter-date-calendar-day-2026-12-02').click();
    await page.getByTestId('order-filter-date-done').click();
    await expect(page.getByTestId('order-filter-date')).toHaveText('Today');
    await expectRows(page, ['ord_1004', 'ord_1007', 'ord_1009', 'ord_1010']);
    await page.getByTestId('order-filter-date').click();
    await page.getByTestId('order-filter-date-calendar-day-2026-12-01').click();
    await page.getByTestId('order-filter-date-done').click();
    await expect(page.getByTestId('order-filter-date')).toHaveText('Yesterday');
    await expectRows(page, ['ord_9', 'ord_10', 'ord_1001', 'ord_1002']);
  });

  test('(e7) the date popover\'s Done and its selected and unselected preset rows are 14 px, as v2', async ({ page }) => {
    const date = page.getByTestId('order-filter-date');
    const done = page.getByTestId('order-filter-date-done');
    await date.click();
    await page.getByTestId('order-filter-date-calendar-day-2026-12-02').click();
    await done.click();
    await expect(date).toHaveText('Today');
    await date.click();
    const today = page.getByTestId('order-filter-date-today');
    await expect(today).toHaveAttribute('aria-pressed', 'true');
    await expect(today).not.toHaveAttribute('aria-selected');
    expect(await fontSize(await label(done))).toBe(14);
    expect(await fontSize(await label(today))).toBe(14);
    expect(await fontSize(await label(page.getByTestId('order-filter-date-yesterday')))).toBe(14);
  });

  test('(e2) shows the refund under the total', async ({ page }) => {
    await expect(page.getByTestId('order-table-row-ord_10')).toContainText('−$48.00');
  });

  test('(e3) ArrowDown twice and Enter open the second drawn order', async ({ page }) => {
    await page.getByTestId('order-table-keyboard').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('order-table-row-ord_1009')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('order-table-opened')).toHaveText('ord_1009');
  });

  test('(e7) the table sits in a bordered card with Showing under it', async ({ page }) => {
    const card = page.getByTestId('orders-card');
    const showing = page.getByTestId('orders-showing');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('order-table-row-ord_1004')).toHaveCount(1);
    await expect(card.getByTestId('orders-showing')).toHaveCount(0);
    await expect(card).toHaveCSS('border-top-width', '1px');
    await expect(showing).toHaveText('Showing 9 of 9');
    const cardBox = (await card.boundingBox())!;
    expect((await showing.boundingBox())!.y).toBeGreaterThanOrEqual(cardBox.y + cardBox.height - 1);
    const footer = (await showing.locator('xpath=..').boundingBox())!;
    expect(Math.abs(footer.y - (cardBox.y + cardBox.height) - 8)).toBeLessThanOrEqual(1);
    const search = (await page.getByTestId('orders-search').locator('xpath=..').boundingBox())!;
    const bar = (await page.getByTestId('order-filter-bar').boundingBox())!;
    expect(Math.abs(bar.y - (search.y + search.height) - 12)).toBeLessThanOrEqual(1);
    await expect(page.getByTestId('order-table-opened')).toBeHidden();
  });

  test('(e8) Search Orders narrows the rows and the count', async ({ page }) => {
    const search = page.getByTestId('orders-search');
    await search.fill('ana');
    await expectRows(page, ['ord_9']);
    await expect(page.getByTestId('orders-showing')).toHaveText('Showing 1 of 9');
    await search.fill('1009');
    await expectRows(page, ['ord_1009']);
    await search.fill('100');
    await expectRows(page, ['ord_1001', 'ord_1002', 'ord_1004', 'ord_1007', 'ord_1009']);
    await search.fill('');
    await expect(rows(page)).toHaveCount(9);
  });

  test('(e9) a customer pill filters by that customer and opens nothing', async ({ page }) => {
    await page.getByTestId('store-order-customer-ord_1009').click();
    await expectRows(page, ['ord_1009']);
    await expect(page.getByTestId('order-filter-customer')).toHaveText('Finn Byrne');
    await expect(page.getByTestId('order-table-opened')).toHaveText('');
  });

  test('(e10) the Cashier column shows each order\'s cashier pill', async ({ page }) => {
    await expect(page.getByTestId('order-table-head-cashier')).toBeVisible();
    await expect(page.getByTestId('order-table-row-ord_9')).toContainText('Brenda Walsh');
    await expect(page.getByTestId('order-table-row-ord_1010')).toContainText('Brenda Walsh');
  });

  test('(e11) the filter pills draw v2\'s glyphs', async ({ page }) => {
    for (const pill of ['status', 'paymentMethod', 'customer', 'cashier', 'store', 'date']) {
      await expect(page.getByTestId('pill-icon-' + pill).locator('svg')).toHaveCount(1);
    }
    await expect(page.getByTestId('pill-icon-register')).toHaveCount(0);
    await expect(page.getByTestId('order-filter-status')).toHaveText('Status');
  });

  test('(e12) Date Created reads Today or Yesterday and a 24-hour time, as v2', async ({ page }) => {
    await expect(page.getByTestId('order-table-row-ord_1010')).toContainText('Today · 15:10');
    await expect(page.getByTestId('order-table-row-ord_9')).toContainText('Yesterday · 09:12');
    await expect(page.getByTestId('order-table-day-2026-12-02')).toHaveText('Today');
    await expect(page.getByTestId('order-table-day-2026-12-01')).toHaveText('Yesterday');
  });

  test("(e12b) an older day reads v2's EEE d MMM with no comma and the heading v2's EEEE, d MMM yyyy", async ({ page }) => {
    const row = page.getByTestId('order-table-row-ord_11');
    await expect(row).toContainText('Mon 14 Sep · 10:30');
    await expect(page.getByTestId('order-table-day-2026-09-14')).toHaveText('Monday, 14 Sep 2026');
    await expect(row).not.toContainText(',');
    await expect(row).not.toContainText('Sept');
  });

  test('(e13) the pill row is v2\'s: seven pills in order, cashier and store preselected', async ({ page }) => {
    const pills: [string, string][] = [
      ['order-filter-status', 'Status'],
      ['order-filter-payment-method', 'Payment Method'],
      ['order-filter-customer', 'Select Customer'],
      ['order-filter-cashier', 'Brenda Walsh'],
      ['order-filter-store', 'US Store'],
      ['order-filter-register', 'Select register'],
      ['order-filter-date', 'Date range'],
    ];
    let lastX = -Infinity;
    for (const [id, text] of pills) {
      const pill = page.getByTestId(id);
      await expect(pill).toHaveText(text);
      const x = (await pill.boundingBox())!.x;
      expect(x).toBeGreaterThan(lastX);
      lastX = x;
    }
    await expect(page.getByTestId('order-filter-cashier-remove')).toBeVisible();
    await expect(page.getByTestId('order-filter-store-remove')).toBeVisible();
    await expect(page.getByTestId('orders-filter-clear-all')).toHaveCount(0);
  });

  test('(e14) Select register narrows the rows; removing the cashier and store keeps them all', async ({ page }) => {
    const register = page.getByTestId('order-filter-register');
    await register.click();
    await page.getByTestId('order-filter-register-reg_2').click();
    await expectRows(page, ['ord_10', 'ord_1004', 'ord_1010']);
    await expect(register).toHaveText('Register 2');
    await page.getByTestId('order-filter-register-remove').click();
    await expect(rows(page)).toHaveCount(9);
    await page.getByTestId('order-filter-cashier-remove').click();
    await page.getByTestId('order-filter-store-remove').click();
    await expect(rows(page)).toHaveCount(9);
    await expect(page.getByTestId('order-filter-cashier')).toHaveText('Select Cashier');
    await expect(page.getByTestId('order-filter-store')).not.toHaveText('US Store');
    await expect(page.getByTestId('orders-filter-clear-all')).toBeVisible();
    await page.getByTestId('orders-filter-clear-all').click();
    await expect(page.getByTestId('order-filter-cashier')).toHaveText('Brenda Walsh');
    await expect(page.getByTestId('order-filter-store')).toHaveText('US Store');
  });

  test('(e15) v2\'s unlabelled POS glyph column sits between Date Created and Cashier', async ({ page }) => {
    const head = page.getByTestId('order-table-head-created_via');
    await expect(head).toHaveText('');
    const x = async (id: string) => (await page.getByTestId('order-table-head-' + id).boundingBox())!.x;
    const glyphX = await x('created_via');
    expect(glyphX).toBeGreaterThan(await x('date_created'));
    expect(glyphX).toBeLessThan(await x('cashier'));
    const glyph = rows(page).first().getByTestId(/^store-order-created-via-/);
    await expect(glyph).toHaveAttribute('aria-label', 'POS Store');
    expect((await glyph.locator('svg').boundingBox())!.width).toBe(18);
  });

  test('(e17) Sync sits after the count below the card and leaves the count unchanged', async ({ page }) => {
    const sync = page.getByTestId('orders-sync');
    const showing = page.getByTestId('orders-showing');
    await expect(sync).toBeVisible();
    await expect(sync).toHaveAccessibleName('Sync');
    const button = (await sync.boundingBox())!;
    const count = (await showing.boundingBox())!;
    const card = (await page.getByTestId('orders-card').boundingBox())!;
    expect(button.x).toBeGreaterThanOrEqual(count.x + count.width);
    expect(Math.abs(button.y + button.height / 2 - (count.y + count.height / 2))).toBeLessThanOrEqual(4);
    expect(button.y).toBeGreaterThanOrEqual(card.y + card.height);
    expect(button.y + button.height).toBeLessThan(card.y + card.height + 60);
    const before = await showing.innerText();
    await sync.click();
    await expect(showing).toHaveText(before);
  });

  test('(e16) an unmapped created_via word draws v2\'s help glyph inside its 46 px column, on one line', async ({ page }) => {
    const glyph = page.getByTestId('store-order-created-via-ord_1004');
    await expect(glyph).toHaveAttribute('aria-label', 'rest-api');
    expect((await glyph.locator('svg').boundingBox())!.width).toBe(18);
    const box = (await glyph.boundingBox())!;
    const head = (await page.getByTestId('order-table-head-created_via').boundingBox())!;
    const cashier = (await page.getByTestId('order-table-head-cashier').boundingBox())!;
    const date = (await page.getByTestId('order-table-head-date_created').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(head.x);
    expect(box.x + box.width).toBeLessThanOrEqual(head.x + head.width);
    expect(box.x + box.width).toBeLessThanOrEqual(cashier.x);
    expect(box.x).toBeGreaterThanOrEqual(date.x + date.width);
    const pos = (await page.getByTestId('store-order-created-via-ord_1010').boundingBox())!;
    expect(Math.abs(box.height - pos.height)).toBeLessThanOrEqual(1);
    expect(box.height).toBeLessThanOrEqual(32);
    const word = page.getByText('rest-api', { exact: true });
    await expect(word).toHaveCount(0);
    await glyph.hover();
    await expect(word).toBeVisible();
  });

  test("(e18) admin and checkout draw v2's WordPress and globe glyphs, each a button named by v2's label", async ({ page }) => {
    const admin = page.getByTestId('store-order-created-via-ord_9');
    const checkout = page.getByTestId('store-order-created-via-ord_10');
    await expect(admin).toHaveRole('button');
    await expect(admin).toHaveAttribute('aria-label', 'WP Admin');
    await expect(checkout).toHaveRole('button');
    await expect(checkout).toHaveAttribute('aria-label', 'Online Store');
    expect((await admin.locator('svg').boundingBox())!.width).toBe(18);
    expect((await checkout.locator('svg').boundingBox())!.width).toBe(18);
    await checkout.hover();
    await expect(page.getByText('Online Store', { exact: true })).toBeVisible();
  });

  test('(e19) one header bar: the root "pos" bar is hidden and the screen keeps its own bar', async ({ page }) => {
    await expect(page.getByText('pos', { exact: true })).toHaveCount(0);
    const title = (await page.getByText('OrderTable', { exact: true }).boundingBox())!;
    expect(title.y).toBeLessThan(64);
    const search = (await page.getByTestId('orders-search').boundingBox())!;
    expect(search.y).toBeLessThan(128);
  });

  test('saves the parity screenshot beside v2', async ({ page }) => {
    const dir = `${SCREENS}/tallyui/order-table`;
    await page.screenshot({ path: parityShot(`${dir}/demo-order-table-light.jpg`), type: 'jpeg' });
    if (RETAKE_PARITY_SHOTS && existsSync(`${SCREENS}/v2/orders.jpg`)) copyFileSync(`${SCREENS}/v2/orders.jpg`, `${dir}/v2-order-table-light.jpg`);
  });
});

test.describe('OrderTable cold load at 390', () => {
  for (const hasTouch of [false, true]) {
    test.describe(`hasTouch ${hasTouch}`, () => {
      test.use({ viewport: { width: 390, height: 844 }, hasTouch });

      test('never draws a column head before the rows', async ({ page }) => {
        await page.addInitScript(() => {
          const state = window as unknown as { __sawColumnHead?: boolean };
          new MutationObserver(() => {
            if (document.querySelector('[role="columnheader"]')) state.__sawColumnHead = true;
          }).observe(document, { subtree: true, childList: true });
        });
        await page.goto('/pos/order-table');
        await expect(rows(page)).toHaveCount(9);
        expect(await page.evaluate(() => (window as unknown as { __sawColumnHead?: boolean }).__sawColumnHead)).toBeFalsy();
      });
    });
  }
});

test.describe('OrderTable on a phone (360)', () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test('(E-PH) at 360 the list runs edge to edge under a 16 px gutter, as v2', async ({ page }) => {
    await page.goto('/pos/order-table');
    await expect(rows(page)).toHaveCount(9);
    const card = page.getByTestId('orders-card');
    const box = (await card.boundingBox())!;
    expect(Math.abs(box.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - 360)).toBeLessThanOrEqual(1);
    await expect(card).toHaveCSS('border-left-width', '0px');
    await expect(card).toHaveCSS('border-top-left-radius', '0px');
    await expect(card).toHaveCSS('border-top-width', '1px');
    const search = (await page.getByTestId('orders-search').locator('xpath=..').boundingBox())!;
    expect(Math.abs(search.x - 8)).toBeLessThanOrEqual(1);
    const bar = (await page.getByTestId('order-filter-bar').boundingBox())!;
    expect(Math.abs(bar.y - (search.y + search.height) - 16)).toBeLessThanOrEqual(1);
    const footer = page.getByTestId('orders-showing').locator('xpath=..');
    const footerBox = (await footer.boundingBox())!;
    expect(Math.abs(footerBox.y - (box.y + box.height) - 8)).toBeLessThanOrEqual(1);
    await expect(footer).toHaveCSS('padding-top', '0px');
    await expect(footer).toHaveCSS('padding-left', '16px');
    await expect(footer).toHaveCSS('padding-bottom', '16px');
  });
});

test.describe('OrderTable on a phone (390)', () => {
  test.use({ hasTouch: true });
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pos/order-table');
    await expect(rows(page)).toHaveCount(9);
  });

  test('fits day headings and two-line orders on the phone and opens the tapped row', async ({ page }) => {
    await expect(page.getByRole('columnheader')).toHaveCount(0);
    const row = page.getByTestId('order-table-row-ord_1002');
    for (const text of ['#1002', 'Chloé Martin', 'Yesterday', 'Cash + Card']) await expect(row).toContainText(text);
    await expect(row).not.toContainText('16:30');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.getByRole('rowheader', { name: /^today$/i })).toBeVisible();
    await expect(page.getByRole('rowheader', { name: /^yesterday$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open order', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('order-table-list-row-ord_1002')).toHaveAccessibleName(/1002/);
    await page.getByTestId('order-table-list-row-ord_1002').tap();
    await expect(page.getByTestId('order-table-opened')).toHaveText('ord_1002');
  });
});

test('the orders search box is 640 px at 1280 and full width at 390', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/order-table');
  const box = () => page.getByTestId('orders-search').locator('xpath=..').boundingBox();
  await expect(page.getByTestId('orders-search')).toBeVisible();
  expect(Math.abs((await box())!.width - 640)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId('orders-search')).toBeVisible();
  const phone = (await box())!;
  expect(phone.width).toBeLessThan(390);
  expect(phone.width).toBeGreaterThanOrEqual(390 - 2 * 8 - 2);
});
