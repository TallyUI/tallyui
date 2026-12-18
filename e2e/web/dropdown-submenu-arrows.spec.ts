import { test, expect } from '@playwright/test';

test('ArrowRight enters the Share sub menu and ArrowLeft returns to its trigger', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ui/dropdown-menu');
  await page.getByText('Actions', { exact: true }).click();
  const share = page.getByRole('menuitem', { name: 'Share via...' });
  await share.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Email' })).toBeFocused();
  await expect(share).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(share).toBeFocused();
  await expect(share).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Email', { exact: true })).toHaveCount(0);
});

test('Escape returns focus to Share and a second Escape closes the menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ui/dropdown-menu');
  await page.getByText('Actions', { exact: true }).click();
  const share = page.getByRole('menuitem', { name: 'Share via...' });
  await share.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Email' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(share).toBeFocused();
  await expect(share).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Email', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Paste', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Paste', { exact: true })).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Actions' })).toBeFocused();
});
