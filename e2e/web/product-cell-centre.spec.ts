import { expect, test, type Page } from '@playwright/test';

// #2542: every ProductTable body cell centres its content on the row, as v2's products table.
const ROWS = '[data-testid^="product-row-"]:has(> [role="cell"])';
let errors: string[] = [];

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

type Cell = { row: string | null; index: number; off: number; clip: boolean; slack: number; measured: boolean };

function measure(page: Page): Promise<Cell[]> {
  return page.$$eval(ROWS, (rows) => rows.flatMap((row) => {
    const rb = row.getBoundingClientRect();
    const rs = getComputedStyle(row);
    const borderTop = parseFloat(rs.borderTopWidth);
    const borderBottom = parseFloat(rs.borderBottomWidth);
    // The reference is the row, not the cell: a row that stops stretching its cells leaves each cell content-high,
    // so its content is centred on the cell but not on the row.
    const rowCentre = (rb.top + borderTop + rb.bottom - borderBottom) / 2;
    const rowInner = rb.height - borderTop - borderBottom;
    return Array.from(row.querySelectorAll(':scope > [role="cell"]')).map((cell, index) => {
      const c = cell.getBoundingClientRect();
      const kids = Array.from(cell.children).map((k) => k.getBoundingClientRect()).filter((r) => r.height > 0);
      const base = { row: row.getAttribute('data-testid'), index };
      if (!kids.length) return { ...base, off: NaN, clip: false, slack: NaN, measured: false };
      const top = Math.min(...kids.map((r) => r.top));
      const bottom = Math.max(...kids.map((r) => r.bottom));
      return {
        ...base,
        off: Math.abs((top + bottom) / 2 - rowCentre),
        clip: top < c.top - 0.5 || bottom > c.bottom + 0.5,
        slack: rowInner - (bottom - top),
        measured: true,
      };
    });
  }));
}

function expectCentred(cells: Cell[], rows: string[], perRow: number) {
  expect(cells).toHaveLength(rows.length * perRow);
  expect([...new Set(cells.map((cell) => cell.row))]).toEqual(rows.map((id) => `product-row-${id}`));
  for (const cell of cells) {
    expect(cell.measured, JSON.stringify(cell)).toBe(true);
    expect(cell.clip, JSON.stringify(cell)).toBe(false);
    expect(cell.off, JSON.stringify(cell)).toBeLessThanOrEqual(1);
  }
  // Slack proves the centring is meaningful: content shorter than the row would show a top-aligned cell.
  for (const id of rows) {
    const own = cells.filter((cell) => cell.row === `product-row-${id}`);
    expect(own, `product-row-${id}`).toHaveLength(perRow);
    expect(own.filter((cell) => cell.slack >= 8).length, `product-row-${id} ${JSON.stringify(own)}`).toBeGreaterThanOrEqual(3);
  }
}

test('C1: product table cells centre on the thumbnail', async ({ page }) => {
  await page.goto('/pos/product-table');
  await expect(page.locator(ROWS)).toHaveCount(3);
  await expect(page.getByTestId('product-row-shirt').locator(':scope > [role="cell"]').first().locator('img')).toHaveCount(1);
  expectCentred(await measure(page), ['shirt', 'mug', 'hoodie'], 8);
});

test('C2: products screen cells centre on the row', async ({ page }) => {
  await page.goto('/pos/products-screen');
  await expect(page.getByTestId('filter-chip-inStock')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('filter-chip-inStock').click();
  await expect(page.getByTestId('products-showing')).toHaveText('Showing 5 of 5');
  await expect(page.locator(ROWS)).toHaveCount(5);
  // The products screen opens sorted by Product name ascending (PROD-DEFAULT-SORT).
  // Seven cells: v2's read-only open column (a disabled chevron) ends each row.
  expectCentred(await measure(page), ['scarf', 'mug', 'gift-card', 'tee', 'beanie'], 7);
});
