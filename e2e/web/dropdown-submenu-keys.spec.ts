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

// v2 AnchoredSubTrigger: an open sub menu's trigger rests on bg-muted (#f3f4f6); focus still paints bg-accent (#eaf4ff).
test('An open sub menu keeps a resting highlight on Share via...', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ui/dropdown-menu');
  await page.getByText('Actions', { exact: true }).click();
  const share = page.getByRole('menuitem', { name: 'Share via...' });
  const email = page.getByRole('menuitem', { name: 'Email' });
  await expect(share).toBeVisible();
  await expect(share).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await share.focus();
  await page.keyboard.press('ArrowRight');
  await expect(email).toBeFocused();
  await expect(share).toHaveCSS('background-color', 'rgb(243, 244, 246)');
  await page.keyboard.press('ArrowLeft');
  await expect(share).toBeFocused();
  await expect(share).toHaveCSS('background-color', 'rgb(234, 244, 255)');
});

test('A click opens Share via... and it rests on bg-muted once focus enters the sub menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ui/dropdown-menu');
  await page.getByText('Actions', { exact: true }).click();
  const share = page.getByRole('menuitem', { name: 'Share via...' });
  const email = page.getByRole('menuitem', { name: 'Email' });
  await share.click();
  await expect(email).toBeVisible();
  await expect(share).toHaveAttribute('aria-expanded', 'true');
  await expect(share).toHaveCSS('background-color', 'rgb(234, 244, 255)');
  await email.focus();
  await expect(share).toHaveCSS('background-color', 'rgb(243, 244, 246)');
  await page.keyboard.press('Escape');
  await expect(email).toBeHidden();
  await expect(share).toBeFocused();
  await expect(share).toHaveCSS('background-color', 'rgb(234, 244, 255)');
});
