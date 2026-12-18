import { test, expect } from '@playwright/test';

test('Dropdown menu navigation stays in the open submenu and suppresses the browser context menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ui/dropdown-menu');
  await page.getByText('Actions', { exact: true }).click();
  const share = page.getByRole('menuitem', { name: 'Share via...' });
  await expect(share).toBeVisible();
  await share.focus();
  await page.keyboard.press(' ');
  const email = page.getByRole('menuitem', { name: 'Email' });
  await email.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Slack' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: 'Copy Link' })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(email).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(email).toBeFocused();
  await expect(share).toHaveAttribute('aria-expanded', 'true');

  const prevented = await email.evaluate((item) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    item.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
});
