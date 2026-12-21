import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ConnectorProvider } from '@tallyui/core';
import { ProductPrice } from '../product/product-price';
import { createTestConnector, wooDoc, medusaDoc } from './helpers';
import { findFiber, renderedClasses } from './fiber';

describe('ProductPrice', () => {
  // The range price nests its "from" words in their own Text, so match the element whose whole text is `text`.
  const whole = (text: string) => (_: string, node: Element | null) =>
    node?.textContent === text && !Array.from(node.children).some((child) => child.textContent === text);

  it('renders WooCommerce price with default $ symbol', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={wooDoc} />
      </ConnectorProvider>
    );
    expect(screen.getByText('$1299.00')).toBeDefined();
  });

  it('formats a Medusa price in the currency the backend gives', () => {
    const connector = createTestConnector('medusa');
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={medusaDoc} locale="en-US" />
      </ConnectorProvider>
    );
    expect(screen.getByText('$1,299.00')).toBeDefined();
  });

  it('uses the provider store currency for backends whose documents omit it', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}>
        <ProductPrice doc={wooDoc} locale="en-US" />
      </ConnectorProvider>
    );
    expect(screen.getByText('€1,299.00')).toBeDefined();
    const price = screen.getByText('€1,299.00');
    expect(price.style.fontVariant).toBe('tabular-nums');
  });

  it('merges tabular numerals with caller text styles', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={wooDoc} style={[{ marginTop: 3 }, { marginBottom: 5 }]} />
      </ConnectorProvider>
    );
    const price = screen.getByText('$1299.00');
    expect(price.style.fontVariant).toBe('tabular-nums');
    expect(price.style.marginTop).toBe('3px');
    expect(price.style.marginBottom).toBe('5px');
  });

  it('shows a Medusa sale price list price with the base price it replaces', () => {
    const connector = createTestConnector('medusa');
    const variant = {
      ...medusaDoc.variants[0],
      prices: [{ amount: 20, currency_code: 'eur' }],
      // Priced mode (D2b): the store API's calculated price carries both the
      // sale amount and the original amount it replaces.
      calculated_price: {
        currency_code: 'eur',
        calculated_amount: 16,
        original_amount: 20,
        calculated_price: { price_list_type: 'sale' },
      },
    };
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={{ ...medusaDoc, variants: [variant] }} locale="en-US" />
      </ConnectorProvider>
    );
    const price = screen.getByText(/€16\.00/);
    expect(price.textContent).toBe('€16.00 (was €20.00)');
    const was = screen.getByText('(was €20.00)');
    expect(was.style.textDecoration).toContain('line-through');
  });

  it('renders custom currency symbol', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={wooDoc} currencySymbol="€" />
      </ConnectorProvider>
    );
    expect(screen.getByText('€1299.00')).toBeDefined();
  });

  it('renders dash when price is missing', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={{}} />
      </ConnectorProvider>
    );
    expect(screen.getByText('-')).toBeDefined();
  });

  it('keeps the dash muted when className sets a colour', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={{}} className="font-bold text-foreground" />
      </ConnectorProvider>
    );
    const classes = renderedClasses(screen.getByText('-'));
    expect(classes).toContain('text-muted-foreground');
    expect(classes).toContain('font-bold');
    expect(classes).not.toContain('text-foreground');
  });

  it('shows "from" the lowest price when variant prices differ', () => {
    const connector = createTestConnector('medusa');
    const variants = [
      { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 10, currency_code: 'eur' }] },
      { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 11, currency_code: 'eur' }] },
    ];
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={{ ...medusaDoc, variants }} locale="en-US" />
      </ConnectorProvider>
    );
    expect(screen.getByText(whole('from €10.00'))).toBeDefined();
  });

  it('renders the default variant\'s price when showFromPrice is false', () => {
    const connector = createTestConnector('medusa');
    const variants = [
      { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 10, currency_code: 'eur' }] },
      { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 11, currency_code: 'eur' }] },
    ];
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={{ ...medusaDoc, variants }} locale="en-US" showFromPrice={false} />
      </ConnectorProvider>
    );
    expect(screen.getByText('€10.00')).toBeDefined();
  });

  describe('variantPrices', () => {
    const doc = {
      ...medusaDoc,
      variants: [
        { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 10, currency_code: 'eur' }] },
        { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 11, currency_code: 'eur' }] },
      ],
    };

    it('VP1: range shows the lowest - highest with no from words', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" variantPrices="range" />
        </ConnectorProvider>
      );
      expect(screen.getByTestId('product-price-range').textContent).toBe('€10.00 - €11.00');
      expect(screen.queryByText(/from/)).toBeNull();
    });

    it('VP2: the range row wraps and lines up on the right like v2', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" variantPrices="range" />
        </ConnectorProvider>
      );
      const range = findFiber(screen.getByTestId('product-price-range'), (fiber) => fiber.memoizedProps?.testID === 'product-price-range');
      expect(String(range?.memoizedProps?.className).split(/\s+/)).toEqual(expect.arrayContaining(['flex-row', 'flex-wrap', 'justify-end', 'gap-1']));
    });

    it('VP3: range with matching variant prices shows the one price', () => {
      const variants = doc.variants.map((variant) => ({ ...variant, prices: [{ amount: 10, currency_code: 'eur' }] }));
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={{ ...doc, variants }} locale="en-US" variantPrices="range" />
        </ConnectorProvider>
      );
      expect(screen.queryByTestId('product-price-range')).toBeNull();
      expect(screen.getByText('€10.00')).toBeDefined();
    });

    it('VP4: showFromPrice false wins over range', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" variantPrices="range" showFromPrice={false} />
        </ConnectorProvider>
      );
      expect(screen.queryByTestId('product-price-range')).toBeNull();
      expect(screen.getByText('€10.00')).toBeDefined();
    });

    it('VP5: the default is still from', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" />
        </ConnectorProvider>
      );
      expect(screen.getByText(whole('from €10.00'))).toBeDefined();
      expect(screen.queryByTestId('product-price-range')).toBeNull();
    });

    it('VP6: the caller className reaches each range Text', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" variantPrices="range" className="font-normal text-foreground" />
        </ConnectorProvider>
      );
      for (const part of [screen.getByText('€10.00'), screen.getByText('-'), screen.getByText('€11.00')]) {
        expect(renderedClasses(part)).toEqual(expect.arrayContaining(['font-normal', 'text-foreground']));
      }
    });

    it('VP7: a caller accessibilityLabel lands once, on the range row', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" variantPrices="range" accessibilityLabel="Tee price" />
        </ConnectorProvider>
      );
      const labelled = document.querySelectorAll('[aria-label="Tee price"]');
      expect(labelled).toHaveLength(1);
      expect(labelled[0]).toBe(screen.getByTestId('product-price-range'));
    });

    it('VP8: the range row is labelled with the range and its Texts carry no label', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" variantPrices="range" />
        </ConnectorProvider>
      );
      const range = screen.getByTestId('product-price-range');
      expect(range.getAttribute('aria-label')).toBe('€10.00 - €11.00');
      expect(range.querySelectorAll('[aria-label]').length).toBe(0);
    });

    it('VP9: a caller testID lands once', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" variantPrices="range" testID="tee-price" />
        </ConnectorProvider>
      );
      expect(screen.getAllByTestId('tee-price')).toHaveLength(1);
      expect(screen.queryByTestId('product-price-range')).toBeNull();
    });

    it('VP10: rangeSeparator draws its own glyph and the label spaces it', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" variantPrices="range" rangeSeparator="–" />
        </ConnectorProvider>
      );
      const range = screen.getByTestId('product-price-range');
      expect(range.textContent).toBe('€10.00–€11.00');
      expect(range.getAttribute('aria-label')).toBe('€10.00 – €11.00');
    });

    it('VP11: the caller\'s other props land once, on the range row only', () => {
      render(
        <ConnectorProvider connector={createTestConnector('medusa')}>
          <ProductPrice doc={doc} locale="en-US" variantPrices="range" nativeID="tee-price-native" aria-describedby="tee-price-hint" />
        </ConnectorProvider>
      );
      const range = screen.getByTestId('product-price-range');
      const identified = document.querySelectorAll('#tee-price-native');
      expect(identified).toHaveLength(1);
      expect(identified[0]).toBe(range);
      const described = document.querySelectorAll('[aria-describedby="tee-price-hint"]');
      expect(described).toHaveLength(1);
      expect(described[0]).toBe(range);
    });

    it('VP12: a blank rangeSeparator falls back to v2\'s dash', () => {
      for (const value of ['', '  ']) {
        render(
          <ConnectorProvider connector={createTestConnector('medusa')}>
            <ProductPrice doc={doc} locale="en-US" variantPrices="range" rangeSeparator={value} />
          </ConnectorProvider>
        );
        const range = screen.getByTestId('product-price-range');
        expect(range.textContent).toBe('€10.00 - €11.00');
        expect(range.getAttribute('aria-label')).toBe('€10.00 - €11.00');
        cleanup();
      }
    });
  });

  it('uses a custom fromLabel', () => {
    const connector = createTestConnector('medusa');
    const variants = [
      { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 10, currency_code: 'eur' }] },
      { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 11, currency_code: 'eur' }] },
    ];
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={{ ...medusaDoc, variants }} locale="en-US" fromLabel="ab" />
      </ConnectorProvider>
    );
    expect(screen.getByText(whole('ab €10.00'))).toBeDefined();
  });

  it('uses formatFrom for a price-after word order', () => {
    const connector = createTestConnector('medusa');
    const variants = [
      { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 10, currency_code: 'eur' }] },
      { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 11, currency_code: 'eur' }] },
    ];
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={{ ...medusaDoc, variants }} locale="en-US" formatFrom={(p) => `${p} ab`} />
      </ConnectorProvider>
    );
    expect(screen.getByText(whole('€10.00 ab'))).toBeDefined();
  });

  it('prefers formatFrom over fromLabel when both are given', () => {
    const connector = createTestConnector('medusa');
    const variants = [
      { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 10, currency_code: 'eur' }] },
      { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 11, currency_code: 'eur' }] },
    ];
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={{ ...medusaDoc, variants }} locale="en-US" fromLabel="ab" formatFrom={(p) => `${p} zu`} />
      </ConnectorProvider>
    );
    expect(screen.getByText(whole('€10.00 zu'))).toBeDefined();
  });

  it('shows the range even when the default variant has no price in that currency', () => {
    const connector = createTestConnector('medusa');
    const variants = [
      { ...medusaDoc.variants[0], id: 'var-0', prices: [{ amount: 5, currency_code: 'usd' }] },
      { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 10, currency_code: 'eur' }] },
      { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 11, currency_code: 'eur' }] },
    ];
    render(
      <ConnectorProvider connector={connector} traitContext={{ currency: 'EUR' }}>
        <ProductPrice doc={{ ...medusaDoc, variants }} locale="en-US" />
      </ConnectorProvider>
    );
    expect(screen.getByText(whole('from €10.00'))).toBeDefined();
  });

  it('renders the shared price with no "from" when variants match', () => {
    const connector = createTestConnector('medusa');
    const variants = [
      { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 10, currency_code: 'eur' }] },
      { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 10, currency_code: 'eur' }] },
    ];
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={{ ...medusaDoc, variants }} locale="en-US" />
      </ConnectorProvider>
    );
    expect(screen.getByText('€10.00')).toBeDefined();
  });

  it('shows sale price with "was" indicator for on-sale WooCommerce product', () => {
    const connector = createTestConnector('woo');
    const saleDoc = {
      ...wooDoc,
      price: '499.99',
      sale_price: '499.99',
      regular_price: '599.99',
      on_sale: true,
    };
    render(
      <ConnectorProvider connector={connector}>
        <ProductPrice doc={saleDoc} />
      </ConnectorProvider>
    );
    // The component should show the sale price and "was" regular price
    const el = screen.getByText(/499\.99/);
    expect(el).toBeDefined();
    expect(el.textContent).toContain('was');
    expect(el.textContent).toContain('599.99');
  });

  it('uses the theme price token for regular and range prices, and the sale token for the sale price', () => {
    // react-native-web atomizes className into a hashed class at render time, so the
    // Tailwind class names aren't present on the rendered DOM node (see theme-classes.test.ts
    // for this codebase's convention of asserting class names from source instead).
    // jsdom (this file's test environment) rebases the two-argument
    // `new URL(relative, import.meta.url)` against its fake `location`
    // instead of the given base, so resolve the directory first.
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(here, '../product/product-price.tsx'), 'utf8');
    expect(source).not.toMatch(/text-foreground/);
    expect(source.match(/text-price/g)?.length).toBe(2);
    expect(source).toContain('text-sale');
  });
  describe('showWas', () => {
    const saleDoc = { ...wooDoc, price: '499.99', sale_price: '499.99', regular_price: '599.99', on_sale: true };

    it('PW1: showWas={false} renders an on-sale price without the was price', () => {
      render(
        <ConnectorProvider connector={createTestConnector('woo')}>
          <ProductPrice doc={saleDoc} showWas={false} />
        </ConnectorProvider>
      );
      expect(screen.getByText('$499.99')).toBeDefined();
      expect(screen.queryByText(/\(was/)).toBeNull();
    });

    it('PW2: by default the was price still shows', () => {
      render(
        <ConnectorProvider connector={createTestConnector('woo')}>
          <ProductPrice doc={saleDoc} />
        </ConnectorProvider>
      );
      expect(screen.getByText('(was $599.99)')).toBeDefined();
    });

    it('PW3: wasStyle="tag" draws the struck regular price first; its was words are only the hidden text', () => {
      render(
        <ConnectorProvider connector={createTestConnector('woo')}>
          <ProductPrice doc={saleDoc} wasStyle="tag" />
        </ConnectorProvider>
      );
      const struck = screen.getByText('$599.99');
      expect(struck.style.textDecoration).toContain('line-through');
      const price = struck.parentElement!;
      expect(price.textContent!.startsWith('$599.99 $499.99')).toBe(true);
      expect(Array.from(price.children).filter((child) => child.getAttribute('aria-hidden') !== 'true').map((child) => child.textContent)).toEqual([' (was $599.99)']);
    });

    it('PW4: on web wasStyle="tag" reads the sale price once and first: the struck price is hidden and a visually hidden "(was …)" follows', () => {
      render(
        <ConnectorProvider connector={createTestConnector('woo')}>
          <ProductPrice doc={saleDoc} wasStyle="tag" testID="price" />
        </ConnectorProvider>
      );
      const price = screen.getByTestId('price');
      const struck = screen.getByText('$599.99');
      expect(struck.getAttribute('aria-hidden')).toBe('true');
      const hidden = screen.getByText('(was $599.99)');
      expect(hidden.parentElement).toBe(price);
      expect(hidden.textContent).toBe(' (was $599.99)');
      // DOM order: the struck price, the sale price, then the hidden words.
      expect(struck.compareDocumentPosition(hidden) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(price.textContent).toBe('$599.99 $499.99 (was $599.99)');
      expect(Object.fromEntries(['position', 'width', 'height', 'overflow-x', 'overflow-y', 'clip', 'white-space'].map((key) => [key, hidden.style.getPropertyValue(key)])))
        .toEqual({ position: 'absolute', width: '1px', height: '1px', 'overflow-x': 'hidden', 'overflow-y': 'hidden', clip: 'rect(0px, 0px, 0px, 0px)', 'white-space': 'nowrap' });
      expect(price.getAttribute('aria-label')).toBeNull();
      expect(document.querySelectorAll('[aria-label]').length).toBe(0);
    });

    it('PW5: wasStyle="tag" keeps a caller\'s aria-label', () => {
      render(
        <ConnectorProvider connector={createTestConnector('woo')}>
          <ProductPrice doc={saleDoc} wasStyle="tag" aria-label="Sale price" />
        </ConnectorProvider>
      );
      expect(screen.getByLabelText('Sale price')).toBeDefined();
      expect(screen.queryByLabelText('$499.99 (was $599.99)')).toBeNull();
    });

    it('PW6: showWas={false} wins over wasStyle="tag"', () => {
      render(
        <ConnectorProvider connector={createTestConnector('woo')}>
          <ProductPrice doc={saleDoc} showWas={false} wasStyle="tag" />
        </ConnectorProvider>
      );
      expect(screen.getByText('$499.99')).toBeDefined();
      expect(screen.queryByText('$599.99')).toBeNull();
    });
  });
  // v2 tile-words.tsx: the "from" words are their own small muted Text beside the price.
  const rangeDoc = {
    ...medusaDoc,
    variants: [
      { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 20, currency_code: 'eur' }] },
      { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 35, currency_code: 'eur' }] },
    ],
  };
  const labelOf = (outer: HTMLElement) => Array.from(outer.querySelectorAll('*'))
    .map((node) => findFiber(node, (fiber) => typeof fiber.memoizedProps?.className === 'string' && (fiber.memoizedProps.className as string).startsWith('text-xs font-normal text-muted-foreground')))
    .find(Boolean);

  it('F1: the from words are a small muted nested label, the price keeps the outer style', () => {
    render(
      <ConnectorProvider connector={createTestConnector('medusa')}>
        <ProductPrice doc={rangeDoc} locale="en-US" testID="price" className="text-base font-bold text-foreground" />
      </ConnectorProvider>
    );
    const outer = screen.getByTestId('price');
    expect(outer.textContent).toBe('from €20.00');
    expect(labelOf(outer)?.memoizedProps?.children).toBe('from');
    expect(renderedClasses(outer)).toEqual(expect.arrayContaining(['text-base', 'font-bold', 'text-foreground']));
  });

  it('F2: a formatFrom that puts the words after the price labels the trailing words', () => {
    render(
      <ConnectorProvider connector={createTestConnector('medusa')}>
        <ProductPrice doc={rangeDoc} locale="en-US" testID="price" formatFrom={(price) => `${price} ab`} />
      </ConnectorProvider>
    );
    const outer = screen.getByTestId('price');
    expect(outer.textContent).toBe('€20.00 ab');
    expect(labelOf(outer)?.memoizedProps?.children).toBe('ab');
  });

  it('F3: a formatFrom without the price renders one plain string', () => {
    render(
      <ConnectorProvider connector={createTestConnector('medusa')}>
        <ProductPrice doc={rangeDoc} locale="en-US" testID="price" formatFrom={() => 'several prices'} />
      </ConnectorProvider>
    );
    const outer = screen.getByTestId('price');
    expect(outer.textContent).toBe('several prices');
    expect(outer.children).toHaveLength(0);
    expect(labelOf(outer)).toBeUndefined();
  });
});
