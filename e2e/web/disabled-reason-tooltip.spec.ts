import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

test('DT1 New coupon shows its reason on hover and Tab without creating a coupon', async ({ page }, testInfo) => {
  const reason = 'New coupons are created when the store is reachable.';
  await page.goto('/pos/add-discount?newCouponOff=1');
  await page.getByTestId('open-add-discount').click();
  await page.getByTestId('add-discount-kind-coupon').click();
  const button = page.getByTestId('add-coupon-new');
  const tip = page.getByRole('tooltip');
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveAccessibleDescription(reason);
  await expect(button).toHaveCSS('cursor', 'default');

  await button.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(reason);
  await page.screenshot({ path: testInfo.outputPath('new-coupon-hover.png') });
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);

  await page.getByTestId('add-coupon-combobox').focus();
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(reason);
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press(key);
    await expect(page.getByTestId('add-discount-applied')).toHaveText('No discount applied');
  }
  await button.click({ force: true });
  await expect(page.getByTestId('add-discount-applied')).toHaveText('No discount applied');
});

test('DT2 the address pin shows its reason on hover and Tab without opening the editor', async ({ page }, testInfo) => {
  const reason = 'Addresses are locked in this demo.';
  await page.goto('/pos/customer-dropdown?addressLocked=1');
  const pin = page.getByTestId('customer-dropdown-address');
  const tip = page.getByRole('tooltip');
  await expect(pin).toHaveAttribute('aria-disabled', 'true');
  await expect(pin).toHaveAccessibleDescription(reason);
  await expect(pin).toHaveCSS('cursor', 'default');

  await pin.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(reason);
  await page.screenshot({ path: testInfo.outputPath('address-pin-hover.png') });
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);

  await page.getByTestId('customer-dropdown-chip').focus();
  await page.keyboard.press('Tab');
  await expect(pin).toBeFocused();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(reason);
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press(key);
    await expect(page.getByTestId('address-editor-dialog')).toHaveCount(0);
  }
  await pin.click({ force: true });
  await expect(page.getByTestId('address-editor-dialog')).toHaveCount(0);
});

test('DT3 billing Edit shows its reason on hover and Shift+Tab without opening the fields', async ({ page }, testInfo) => {
  const reason = /cannot tell which tax applies/;
  await page.goto('/pos/guest-address?orderCreate=8');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await expect(page.getByTestId('cart-checkout')).toHaveText('Checkout £12.00');
  await expect(page.getByTestId('guest-address-cap')).toHaveText('Server order.create 8');
  const pin = page.getByTestId('customer-dropdown-address');
  await pin.click();
  await expect(page.getByTestId('address-editor-dialog')).toBeVisible();
  await page.getByTestId('address-editor-billing-add').click();
  await page.getByTestId('address-editor-billing-country').click();
  await page.getByTestId('address-editor-billing-country-US').click();
  await expect(page.getByTestId('address-editor-billing-country')).toContainText('United States');
  await page.getByTestId('address-editor-billing-city').fill('Austin');
  await page.getByTestId('address-editor-done').click();
  await expect(page.getByTestId('address-editor-dialog')).toHaveCount(0);
  await page.getByTestId('guest-address-cap').click();
  await expect(page.getByTestId('guest-address-cap')).toHaveText('Server order.create 11');
  await expect(pin).toBeEnabled();
  await pin.click();
  await expect(page.getByTestId('address-editor-dialog')).toBeVisible();
  const edit = page.getByTestId('address-editor-billing-edit');
  const tip = page.getByRole('tooltip');
  await expect(edit).toHaveAttribute('aria-disabled', 'true');
  await expect(edit).toHaveAccessibleDescription(reason);
  await expect(edit).toHaveCSS('cursor', 'default');

  await edit.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(reason);
  await page.screenshot({ path: testInfo.outputPath('address-edit-hover.png') });
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);

  await page.getByTestId('address-editor-billing-remove').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(edit).toBeFocused();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(reason);
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press(key);
    await expect(page.getByTestId('address-editor-billing-address1')).toHaveCount(0);
  }
  await edit.click({ force: true });
  await expect(page.getByTestId('address-editor-billing-address1')).toHaveCount(0);
});
