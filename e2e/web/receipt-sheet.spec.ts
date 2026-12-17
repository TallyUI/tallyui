import { test, expect } from '@playwright/test';

const sizes = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

test.describe('ReceiptSheet email form (vendurepos gap 12.1b)', () => {
  for (const size of sizes) {
    test(`refuses, then sends and says Email sent, cleared on reopen at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto('/pos/receipt-sheet?open=1');
      const form = page.getByTestId('receipt-email-form');
      const field = page.getByTestId('receipt-email-address');
      const error = page.getByTestId('receipt-email-error');
      const sent = page.getByTestId('receipt-email-sent');

      await page.getByTestId('receipt-email-button').click();
      await expect(form).toBeVisible();
      await expect(field).toHaveValue('jo@example.com');
      await expect(sent).toHaveCount(0);

      await field.fill('jo.example.com');
      await page.getByTestId('receipt-email-send').click();
      await expect(error).toHaveText('Enter an email address.');

      await field.fill('refused@example.com');
      await page.getByTestId('receipt-email-send').click();
      await expect(error).toHaveText('The store refused this address.');
      await expect(form).toBeVisible();
      await expect(sent).toHaveCount(0);

      await field.fill('sam@example.com');
      await page.getByTestId('receipt-email-send').click();
      await expect(form).toHaveCount(0);
      await expect(sent).toBeVisible();
      await expect(sent).toHaveText('Email sent');
      const box = await sent.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 0.5);

      await page.getByTestId('receipt-close-button').click();
      await page.getByTestId('receipt-sheet-open').click();
      await expect(sent).toHaveCount(0);
    });
  }
});

test.describe('ReceiptSheet v2 layout (receipt.jpg)', () => {
  for (const size of sizes) {
    test(`fits and zooms the paper, aligns the picker and downloads at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto('/pos/receipt-sheet?open=1');
      const well = page.getByTestId('receipt-preview');
      const value = page.getByTestId('receipt-preview-zoom-value');
      const frame = page.getByTestId('receipt-preview-frame');
      await expect(well).toBeVisible();
      await expect(value).toHaveText(/^\d+%$/);
      const wellBox = (await well.boundingBox())!;
      const readZoom = async () => Number.parseInt(await value.innerText(), 10);
      await expect.poll(readZoom).toBeLessThan(100); // A4 (794 px) never fits a sheet at 100%, so this waits for the width fit.
      if (size.width === 1280) {
        const fit = Math.max(10, Math.min(200, Math.floor(((wellBox.width - 24) / 794) * 100)));
        await expect.poll(async () => Math.abs(await readZoom() - fit)).toBeLessThanOrEqual(1);
        const zoom = await readZoom();
        expect(zoom).toBeLessThan(100);
        await expect.poll(async () => Math.abs((await frame.boundingBox())!.width - 794 * zoom / 100)).toBeLessThanOrEqual(2);
      }
      const oldZoom = await readZoom();
      const oldWidth = (await frame.boundingBox())!.width;
      await page.getByTestId('receipt-preview-zoom-in').click();
      await expect(value).toHaveText(`${(Math.floor(oldZoom / 10) + 1) * 10}%`);
      await expect.poll(async () => (await frame.boundingBox())!.width).toBeGreaterThan(oldWidth);

      const settledWell = (await well.boundingBox())!;
      const stepper = (await page.getByTestId('receipt-preview-zoom').boundingBox())!;
      const rightGap = settledWell.x + settledWell.width - stepper.x - stepper.width;
      expect(rightGap).toBeGreaterThanOrEqual(0);
      expect(rightGap).toBeLessThanOrEqual(16);
      expect(stepper.x).toBeGreaterThanOrEqual(settledWell.x);
      expect(stepper.y).toBeGreaterThanOrEqual(settledWell.y);
      expect(stepper.y - settledWell.y).toBeLessThanOrEqual(16);
      expect(stepper.y + stepper.height).toBeLessThanOrEqual(settledWell.y + settledWell.height);

      const row = page.getByTestId('print-sheet-template');
      const rowBox = (await row.boundingBox())!;
      const trigger = (await row.getByTestId('receipt-template-select').boundingBox())!;
      expect(Math.abs(trigger.x - rowBox.x - (140 + 12))).toBeLessThanOrEqual(2);
      expect(Math.abs(trigger.x + trigger.width - rowBox.x - rowBox.width)).toBeLessThanOrEqual(2);

      const email = page.getByTestId('receipt-email-button');
      const pdf = page.getByTestId('receipt-download-pdf-button');
      const print = page.getByTestId('receipt-print-button');
      for (const button of [email, pdf, print]) await expect(button).toBeVisible();
      if (size.width === 1280) {
        const pdfX = (await pdf.boundingBox())!.x;
        expect((await email.boundingBox())!.x).toBeLessThan(pdfX);
        expect(pdfX).toBeLessThan((await print.boundingBox())!.x);
      }
      await pdf.click();
      await expect(pdf).toBeDisabled();
      await expect(pdf).toBeEnabled({ timeout: 3000 });
    });
  }
});
