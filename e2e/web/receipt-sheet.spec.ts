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
      const dialog = page.getByTestId('receipt-email-dialog');
      const field = page.getByTestId('receipt-email-address');
      const error = page.getByTestId('receipt-email-error');
      const sent = page.getByTestId('receipt-email-sent');

      await page.getByTestId('receipt-email-button').click();
      await expect(dialog).toBeVisible();
      await expect(form).toBeVisible();
      await expect(field).toHaveValue('jo@example.com');
      await expect(sent).toHaveCount(0);

      await field.fill('jo.example.com');
      await page.getByTestId('receipt-email-send').click();
      await expect(error).toHaveText('Enter an email address.');

      await field.fill('refused@example.com');
      await page.getByTestId('receipt-email-send').click();
      await expect(error).toHaveText('The store refused this address.');
      await expect(field).toHaveValue('refused@example.com');
      await expect(dialog).toBeVisible();
      await expect(form).toBeVisible();
      await expect(sent).toHaveCount(0);

      await field.fill('sam@example.com');
      await page.getByTestId('receipt-email-send').click();
      await expect(form).toHaveCount(0);
      await expect(dialog).toHaveCount(0);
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

test.describe('ReceiptSheet email dialog layers', () => {
  test.use({ reducedMotion: 'reduce' });

  for (const [width, height] of [[1280, 720], [360, 740], [360, 480]] as const) {
    test(`Escape, scrim and double Send at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/receipt-sheet?open=1');
      const email = page.getByTestId('receipt-email-button');
      const dialog = page.getByTestId('receipt-email-dialog');
      const sheet = page.getByTestId('receipt-dialog');
      await email.click();
      for (const id of ['receipt-email-send', 'receipt-email-cancel', 'receipt-email-dialog-close']) {
        await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(sheet).toBeVisible();

      await email.click();
      await expect(dialog).toBeVisible();
      await page.mouse.click(3, 3);
      await expect(dialog).toHaveCount(0);
      await expect(sheet).toBeVisible();

      await email.click();
      await page.getByTestId('receipt-email-address').fill('sam@example.com');
      await page.getByTestId('receipt-email-send').dblclick();
      await expect(dialog).toHaveCount(0);
      const sent = page.getByTestId('receipt-email-sent');
      await expect(sent).toHaveCount(1);
      await expect(sent).toHaveText('Email sent');
      await expect(page.getByTestId('receipt-email-send-count')).toHaveText('Sends: 1');
    });
  }
});

test.describe('ReceiptSheet email dialog height', () => {
  test.use({ reducedMotion: 'reduce' });

  for (const [width, height] of [[360, 480], [844, 390]] as const) {
    test(`tall form fits at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/receipt-sheet?open=1&tall=1');
      await page.getByTestId('receipt-email-button').click();
      await page.getByTestId('receipt-email-address').fill('refused@example.com');
      await page.getByTestId('receipt-email-send').click();
      await expect(page.getByTestId('receipt-email-error')).toContainText('asked not to receive email receipts');
      await expect(page.getByTestId('receipt-email-save-row')).toHaveCount(1);

      await expect(async () => {
        for (const id of ['receipt-email-send', 'receipt-email-cancel', 'receipt-email-dialog-close']) {
          const box = await page.getByTestId(id).boundingBox();
          expect(box).not.toBeNull();
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.y).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(width);
          expect(box!.y + box!.height).toBeLessThanOrEqual(height);
        }
        const dialog = await page.getByTestId('receipt-email-dialog').boundingBox();
        expect(dialog).not.toBeNull();
        expect(dialog!.height).toBeLessThanOrEqual(height);
      }).toPass({ timeout: 5000 });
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
        const fit = Math.max(10, Math.min(200, Math.floor(((wellBox.width - 26) / 794) * 100))); // 12 px pad and 1 px border each side
        await expect.poll(async () => Math.abs(await readZoom() - fit)).toBeLessThanOrEqual(1);
        const zoom = await readZoom();
        expect(zoom).toBeLessThan(100);
        await expect.poll(async () => Math.abs((await frame.boundingBox())!.width - 794 * zoom / 100)).toBeLessThanOrEqual(2);
      }
      // Two steps out, so the frame is clearly narrower than the well (at the fit it nearly fills it).
      const zoomOut = page.getByTestId('receipt-preview-zoom-out');
      for (let step = 0; step < 2; step++) {
        const before = await readZoom();
        await zoomOut.click();
        await expect.poll(readZoom).toBeLessThan(before);
      }
      const oldZoom = await readZoom();
      await expect.poll(async () => Math.abs((await frame.boundingBox())!.width - 794 * oldZoom / 100)).toBeLessThanOrEqual(2);
      const oldWidth = (await frame.boundingBox())!.width;
      // A frame narrower than the well stays centred; headless Chromium hides scrollbars, so within 2 px.
      await expect.poll(async () => {
        const [f, w] = [(await frame.boundingBox())!, (await well.boundingBox())!];
        return Math.abs(f.x + f.width / 2 - w.x - w.width / 2);
      }).toBeLessThanOrEqual(2);
      await page.getByTestId('receipt-preview-zoom-in').click();
      await expect(value).toHaveText(`${(Math.floor(oldZoom / 10) + 1) * 10}%`);
      await expect.poll(async () => (await frame.boundingBox())!.width).toBeGreaterThan(oldWidth);
      // The scaled canvas sits at the frame's top left, and the frame is as tall as the scaled canvas.
      const canvas = page.getByTestId('receipt-preview-canvas');
      const frameFit = async () => {
        const [f, c] = [(await frame.boundingBox())!, (await canvas.boundingBox())!];
        return Math.abs(f.x - c.x) <= 1 && Math.abs(f.y - c.y) <= 1 && Math.abs(f.height - c.height) <= 2
          ? 'fits' : `frame ${f.x},${f.y} h${f.height} vs canvas ${c.x},${c.y} h${c.height}`;
      };
      await expect.poll(frameFit).toBe('fits');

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
      // v2's template-switcher.tsx uses min-h-12 for the trigger.
      expect(Math.abs(trigger.height - 48)).toBeLessThanOrEqual(1);
      const key = row.getByText('Template');
      if (size.width === 1280) {
        // v2's w-32 key column and 12 px gap start the value 140 px right of the key, as in the shot.
        expect(Math.abs(trigger.x - rowBox.x - (128 + 12))).toBeLessThanOrEqual(2);
      } else {
        expect(Math.abs(trigger.x - rowBox.x)).toBeLessThanOrEqual(2);
        const keyBox = (await key.boundingBox())!;
        expect(keyBox.y + keyBox.height).toBeLessThanOrEqual(trigger.y);
      }
      await expect(key).toHaveCSS('font-weight', '400');
      expect(await key.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(13, 1);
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

    test(`pans a frame wider than the well at 200% at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto('/pos/receipt-sheet?open=1');
      const well = page.getByTestId('receipt-preview');
      const value = page.getByTestId('receipt-preview-zoom-value');
      const frame = page.getByTestId('receipt-preview-frame');
      await expect.poll(async () => Number.parseInt(await value.innerText(), 10)).toBeLessThan(100);
      for (let step = 0; step < 20 && (await value.innerText()) !== '200%'; step++) {
        await page.getByTestId('receipt-preview-zoom-in').click();
      }
      await expect(value).toHaveText('200%');
      await expect.poll(async () => (await frame.boundingBox())!.width).toBeGreaterThan(794 * 2 - 2);
      const wellBox = (await well.boundingBox())!;
      expect((await frame.boundingBox())!.width).toBeGreaterThan(wellBox.width);
      // The left edge is never cut off: it sits at or right of the well's left edge.
      expect((await frame.boundingBox())!.x).toBeGreaterThanOrEqual(wellBox.x);
      // A user's horizontal wheel over the well pans the frame's right edge into view.
      await well.hover();
      await expect.poll(async () => {
        await page.mouse.wheel(3000, 0);
        const box = (await frame.boundingBox())!;
        return box.x + box.width;
      }).toBeLessThanOrEqual(wellBox.x + wellBox.width + 1);
    });
  }
});

test.describe('ReceiptSheet edges (receipt.jpg)', () => {
  for (const size of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
    test(`edges as v2 at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('/pos/receipt-sheet?open=1');
      const sheet = page.getByTestId('receipt-dialog');
      await expect(page.getByTestId('receipt-footer')).toBeVisible();
      await expect.poll(async () => {
        const box = (await sheet.boundingBox())!;
        return Math.abs(box.x + box.width - size.width);
      }, { message: 'right edge' }).toBeLessThanOrEqual(1);
      const m = await page.evaluate(() => {
        const box = (element: Element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        };
        const sheet = document.querySelector('[data-testid="receipt-dialog"]')!;
        const part = (id: string) => sheet.querySelector(`[data-testid="${id}"]`)!;
        const title = Array.from(sheet.querySelectorAll('*')).find(
          (child) => child.childElementCount === 0 && child.textContent === 'Receipt',
        )!;
        const printerKey = Array.from(part('print-sheet-printer').querySelectorAll('*')).find(
          (child) => child.childElementCount === 0 && child.textContent === 'Printer',
        )!;
        const footer = part('receipt-footer');
        return {
          sheet: box(sheet), title: box(title), template: box(part('print-sheet-template')), well: box(part('receipt-preview')),
          printerRow: box(part('print-sheet-printer')), printerKey: box(printerKey),
          templateSelect: box(part('receipt-template-select')), printerSelect: box(part('receipt-printer-select')),
          footer: box(footer), print: box(part('receipt-print-button')),
          buttons: Array.from(footer.querySelectorAll('[role="button"]')).map(box),
        };
      });
      const s = m.sheet;
      const left = (b: typeof s) => b.x - s.x;
      const right = (b: typeof s) => s.x + s.width - (b.x + b.width);
      for (const b of [m.title, m.template, m.well]) expect(Math.abs(left(b) - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(right(m.well) - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(m.footer.x - s.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(m.footer.width - s.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(right(m.print) - 16)).toBeLessThanOrEqual(2);
      expect(m.buttons).toHaveLength(4);
      if (size.width < 640) {
        // Below 640 px the footer stacks its buttons full width.
        for (const b of m.buttons) {
          expect(Math.abs(left(b) - 16)).toBeLessThanOrEqual(2);
          expect(Math.abs(right(b) - 16)).toBeLessThanOrEqual(2);
        }
      }
      const lowest = Math.max(...m.buttons.map((b) => b.y + b.height));
      expect(Math.abs(s.y + s.height - lowest - 16)).toBeLessThanOrEqual(2);
      for (const b of m.buttons) expect(Math.abs(b.height - 44)).toBeLessThanOrEqual(1);
      if (size.width < 768) {
        // Between selects, 4 px bottom padding + 4 px top padding + 36 px key + 4 px gap = 48 px.
        expect(Math.abs(m.printerSelect.y - (m.templateSelect.y + m.templateSelect.height) - 48)).toBeLessThanOrEqual(2);
        // From the row top, 4 px padding + 36 px key + 4 px gap = 44 px.
        expect(Math.abs(m.printerSelect.y - m.printerRow.y - 44)).toBeLessThanOrEqual(2);
        expect(m.printerKey.y + m.printerKey.height).toBeLessThanOrEqual(m.printerSelect.y + 1);
      } else {
        expect(Math.abs(m.printerSelect.y - (m.templateSelect.y + m.templateSelect.height) - 8)).toBeLessThanOrEqual(2);
      }
    });
  }
});

test.describe('ReceiptSheet short windows', () => {
  test.use({ reducedMotion: 'reduce' });

  for (const [width, height] of [[640, 360], [360, 640], [1280, 800]] as const) {
    test(`SW1 ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/receipt-sheet?open=1');
      const preview = page.getByTestId('receipt-preview');
      const body = page.getByTestId('receipt-body');
      const footer = page.getByTestId('receipt-footer');
      await expect(async () => {
        const well = (await preview.boundingBox())!;
        const zoom = (await page.getByTestId('receipt-preview-zoom').boundingBox())!;
        expect(well.height).toBeGreaterThanOrEqual(127);
        expect(zoom.y).toBeGreaterThanOrEqual(well.y - 1);
        expect(zoom.y + zoom.height).toBeLessThanOrEqual(well.y + well.height + 1);
        expect(zoom.x).toBeGreaterThanOrEqual(well.x - 1);
        expect(zoom.x + zoom.width).toBeLessThanOrEqual(well.x + well.width + 1);
        for (const id of ['receipt-close-button', 'receipt-email-button', 'receipt-download-pdf-button', 'receipt-print-button']) {
          const button = (await page.getByTestId(id).boundingBox())!;
          expect(button.x).toBeGreaterThanOrEqual(0);
          expect(button.y).toBeGreaterThanOrEqual(0);
          expect(button.x + button.width).toBeLessThanOrEqual(width);
          expect(button.y + button.height).toBeLessThanOrEqual(height);
        }
        const box = (await body.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual((await footer.boundingBox())!.y + 1);
        if (width === 1280) {
          const template = (await page.getByTestId('receipt-template-select').boundingBox())!;
          expect(template.y - box.y).toBeGreaterThanOrEqual(4 - 0.5);
          expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
        }
      }).toPass({ timeout: 5000 });

      await preview.scrollIntoViewIfNeeded();
      await expect(async () => {
        const well = (await preview.boundingBox())!;
        expect(well.y + well.height).toBeLessThanOrEqual((await footer.boundingBox())!.y + 1);
      }).toPass({ timeout: 5000 });
    });
  }

  test('SW2 360x640: the email dialog leaves the preview its full height', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/pos/receipt-sheet?open=1');
    const body = page.getByTestId('receipt-body');
    const footer = page.getByTestId('receipt-footer');
    const preview = page.getByTestId('receipt-preview');
    const before = (await preview.boundingBox())!.height;
    await page.getByTestId('receipt-email-button').click();
    for (const id of ['receipt-email-send', 'receipt-email-cancel', 'receipt-email-dialog-close']) {
      await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
    }
    await expect(async () => {
      const height = (await preview.boundingBox())!.height;
      expect(height).toBeGreaterThanOrEqual(127);
      expect(Math.abs(height - before)).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 5000 });

    await page.getByTestId('receipt-email-address').fill('sam@example.com');
    await page.getByTestId('receipt-email-address').press('Enter');
    await expect(page.getByTestId('receipt-email-dialog')).toHaveCount(0);
    await expect(async () => {
      const sent = (await page.getByTestId('receipt-email-sent').boundingBox())!;
      expect(sent.y).toBeGreaterThanOrEqual((await body.boundingBox())!.y);
      expect(sent.y + sent.height).toBeLessThanOrEqual((await footer.boundingBox())!.y);
    }).toPass({ timeout: 5000 });
  });
});
