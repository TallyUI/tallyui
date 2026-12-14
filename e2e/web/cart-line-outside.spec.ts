import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
});

test('pressing outside the open strip closes it, and the press still works', async ({ page }) => {
  const total = page.getByRole('button', { name: 'Edit total of Shirt', exact: true });
  await total.click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Add charge', exact: true }).click();
  await expect(total).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('charge-form')).toBeVisible();
});

test("pressing the open row's own name closes it", async ({ page }) => {
  const total = page.getByRole('button', { name: 'Edit total of Shirt', exact: true });
  await total.click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' }).getByText('Shirt', { exact: true }).click();
  await expect(total).toHaveAttribute('aria-expanded', 'false');
});

test("pressing the open row's quantity closes it, and the press opens the quantity keypad", async ({ page }) => {
  await page.goto('/pos/sale-charges?editor=popover');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  const total = page.getByRole('button', { name: 'Edit total of Shirt', exact: true });
  await total.click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('quantity-popover-trigger').click();
  await expect(total).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('quantity-popover')).toBeVisible();
});

test("a short drag on the open row's name is a drag, not a press", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const total = page.getByRole('button', { name: 'Edit total of Shirt', exact: true });
  await total.click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  type ExpandedWindow = Window & { __expanded: (string | null)[] };
  await total.evaluate(node => {
    const values: (string | null)[] = [];
    (window as ExpandedWindow).__expanded = values;
    new MutationObserver(records => {
      records.forEach((_, index) => {
        const next = records[index + 1];
        values.push(next ? next.oldValue : node.getAttribute('aria-expanded'));
      });
    }).observe(node, { attributeFilter: ['aria-expanded'], attributeOldValue: true });
  });
  const { x, y } = await page.getByTestId('cart-line-row').getByText('Shirt', { exact: true }).evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    return { x: box.right - 2, y: box.y + box.height / 2 };
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y, { steps: 5 });
  await page.mouse.up();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await page.waitForTimeout(300);
  const values = await page.evaluate(() => (window as ExpandedWindow).__expanded);
  expect(values).not.toContain('false');
});
