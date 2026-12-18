import { test, expect, type Locator } from '@playwright/test';

// v2 sale-wide.jpg / variable.jpg / categories.jpg: poster names and prices at 14 px, tinted category faces with no
// grey edge, and the drill parent's back badge drawn as the category back badge (a card disc, a 1 px border, a 16 px
// chevron).
const style = (locator: Locator) => locator.evaluate((el) => {
  const css = getComputedStyle(el);
  return {
    fontSize: css.fontSize, lineHeight: css.lineHeight, backgroundColor: css.backgroundColor,
    borderTopWidth: css.borderTopWidth, borderTopColor: css.borderTopColor,
  };
});
const alpha = (color: string) => {
  const parts = color.match(/[\d.]+/g)!.map(Number);
  return color.startsWith('rgba') ? parts[3] : 1;
};

for (const [width, height] of [[1280, 800], [360, 740]] as const) {
  test(`tile faces at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/catalogue-drill-browse');
    const clothing = page.getByTestId('category-tile-15-face');
    await expect(clothing).toBeVisible();
    const tinted = await style(clothing);
    console.log(`[${width}] tinted category face border ${tinted.borderTopWidth} ${tinted.borderTopColor}, background ${tinted.backgroundColor}`);
    expect(tinted.borderTopWidth).toBe('1px');
    expect(alpha(tinted.borderTopColor)).toBe(0);
    const rootShot = testInfo.outputPath(`tile-faces-category-root-${width}.png`);
    await page.screenshot({ path: rootShot });
    console.log(`[${width}] screenshot ${rootShot}`);

    await page.getByTestId('category-tile-15').click();
    const levelFace = page.getByTestId('category-level-parent-face');
    await expect(levelFace).toBeVisible();
    const level = await style(levelFace);
    console.log(`[${width}] category level parent face border ${level.borderTopWidth} ${level.borderTopColor}`);
    expect(alpha(level.borderTopColor)).toBe(0);
    const categoryBack = page.getByTestId('category-level-parent-back');
    const categoryBackStyle = await style(categoryBack);

    const words = page.getByTestId('product-tile-Tee-words');
    const name = await style(words.getByText('Tee', { exact: true }));
    const price = await style(words.getByText(/€20\.00/).last());
    console.log(`[${width}] poster name ${name.fontSize}/${name.lineHeight}, poster price ${price.fontSize}`);
    expect(name.fontSize).toBe('14px');
    expect(name.lineHeight).toBe('17.5px');
    expect(price.fontSize).toBe('14px');

    await page.getByTestId('product-tile-Tee').click();
    await expect(page.getByTestId('variation-tile-81-photo')).toBeVisible();
    const variantPrice = await style(page.getByTestId('variation-tile-81-words').getByText('€20.00', { exact: true }));
    console.log(`[${width}] variant price ${variantPrice.fontSize}`);
    expect(variantPrice.fontSize).toBe('14px');

    const back = page.getByTestId('variations-parent-tile-back');
    const box = (await back.boundingBox())!;
    const backStyle = await style(back);
    const card = await style(page.getByTestId('variation-tile-81-face'));
    const svg = (await back.locator('svg').boundingBox())!;
    console.log(`[${width}] parent back ${box.width}x${box.height}, border ${backStyle.borderTopWidth} ${backStyle.borderTopColor}, background ${backStyle.backgroundColor} (card ${card.backgroundColor}, category back ${categoryBackStyle.backgroundColor}), svg ${svg.width}x${svg.height}`);
    console.log(`[${width}] photo variant face border ${card.borderTopWidth} ${card.borderTopColor}`);
    expect(box.width).toBeCloseTo(24, 0);
    expect(box.height).toBeCloseTo(24, 0);
    expect(backStyle.borderTopWidth).toBe('1px');
    expect(alpha(backStyle.borderTopColor)).toBeGreaterThan(0);
    expect(backStyle.backgroundColor).toBe(card.backgroundColor);
    expect(backStyle).toEqual(categoryBackStyle);
    expect(svg.width).toBeCloseTo(16, 0);
    expect(svg.height).toBeCloseTo(16, 0);
    // A photo face keeps its opaque grey edge.
    expect(card.borderTopWidth).toBe('1px');
    expect(alpha(card.borderTopColor)).toBe(1);
    const drillShot = testInfo.outputPath(`tile-faces-drilled-${width}.png`);
    await page.screenshot({ path: drillShot });
    console.log(`[${width}] screenshot ${drillShot}`);
  });
}
