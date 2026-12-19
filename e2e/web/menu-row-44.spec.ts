import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

test('MR-E1 the + menu rows are 44 px with 14 px text in a 6 px padded panel', async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  const button = page.getByRole('button', { name: 'Add to cart' });
  await button.click();
  const menu = page.getByTestId('customer-dropdown-demo-add-menu');
  await expect(menu).toBeVisible();
  await expect.poll(async () => {
    const b = (await button.boundingBox())!;
    const m = (await menu.boundingBox())!;
    return Math.abs(m.x + m.width - (b.x + b.width));
  }).toBeLessThanOrEqual(2);
  await expect(menu).toHaveCSS('padding-top', '6px');

  const names = ['Add new customer', 'Add custom item', 'Add Fee', 'Add Discount', 'Add Shipping'];
  let previousY: number | undefined;
  for (const [index, name] of names.entries()) {
    const row = menu.getByRole('menuitem', { name, exact: true });
    await expect(row.getByText(name, { exact: true })).toHaveCSS('font-size', '14px');
    const { height, y } = (await row.boundingBox())!;
    expect(height).toBeCloseTo(44, 0);
    if (previousY !== undefined) expect(y - previousY).toBeCloseTo(44, 0);
    if (index > 0) previousY = y;
  }
});

test('MR-E2 the sub menu rows are 44 px', async ({ page }) => {
  await page.goto('/ui/dropdown-menu');
  await page.getByText('Actions', { exact: true }).click();
  const share = page.getByRole('menuitem', { name: 'Share via...' });
  await share.click();
  const email = page.getByRole('menuitem', { name: 'Email' });
  const slack = page.getByRole('menuitem', { name: 'Slack' });
  const link = page.getByRole('menuitem', { name: 'Copy Link' });
  await expect(link).toBeVisible();
  for (const row of [share, email, slack, link]) {
    expect((await row.boundingBox())!.height).toBeCloseTo(44, 0);
  }
  expect((await slack.boundingBox())!.y - (await email.boundingBox())!.y).toBeCloseTo(44, 0);
});
