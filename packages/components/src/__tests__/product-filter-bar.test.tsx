import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { DEFAULT_PRODUCT_FILTERS, ProductFilterBar, type ProductTermFilter } from '../sale/product-filter-bar';
import { ComboboxTrigger } from '../ui/combobox';
import { findFiber, renderedClasses, renderedClassName, renderedProp } from './fiber';

afterEach(() => cleanup());

const TAGS = [{ value: 't1', label: 'Summer' }, { value: 't2', label: 'Organic' }];
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
function withTag(tag: Partial<ProductTermFilter> = {}, onTermPress?: (chip: 'category' | 'tag' | 'brand') => void) {
  const onChange = vi.fn();
  render(<><ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} onTermPress={onTermPress}
    terms={{ tag: { options: TAGS, onChange, ...tag } }} /><PortalHost /></>);
  return onChange;
}
const chipIds = () => screen.getAllByTestId(/^filter-chip-/).map((chip) => chip.getAttribute('data-testid'));

describe('ProductFilterBar', () => {
  it("renders v2's chip set in order when a term handler is given", () => {
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} onTermPress={vi.fn()} />);
    expect(chipIds()).toEqual(['filter-chip-inStock', 'filter-chip-featured', 'filter-chip-onSale',
      'filter-chip-category', 'filter-chip-tag', 'filter-chip-brand']);
    expect(screen.getByText('In Stock')).toBeTruthy();
    expect(screen.getByTestId('filter-chip-inStock').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('filter-chip-featured').getAttribute('aria-pressed')).toBe('false');
  });

  it("the term pills read v2's Category, Tag and Brand", () => {
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} onTermPress={vi.fn()} />);
    expect(screen.getByTestId('filter-chip-category').textContent).toBe('Category');
    expect(screen.getByTestId('filter-chip-tag').textContent).toBe('Tag');
    expect(screen.getByTestId('filter-chip-brand').textContent).toBe('Brand');
  });

  it('FB-PL2: the brand combobox reads Brand with no selection', () => {
    render(<><ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()}
      terms={{ brand: { options: [{ value: 'acme', label: 'Acme' }], onChange: vi.fn() } }} /><PortalHost /></>);
    expect(screen.getByTestId('filter-chip-brand').textContent).toBe('Brand');
  });

  it('hides term chips without onTermPress', () => {
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} />);
    expect(chipIds()).toEqual(['filter-chip-inStock', 'filter-chip-featured', 'filter-chip-onSale']);
  });

  it('draws the accessory after the term pills without changing the chips', () => {
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} onTermPress={vi.fn()}
      termGroups={[{ id: 'facet', label: 'Colour', options: [], onChange: vi.fn() }]}
      accessory={<span data-testid="bar-accessory">Saved</span>} />);
    const accessory = screen.getByTestId('bar-accessory');
    const wrapper = screen.getByTestId('product-filter-bar-accessory');
    expect(wrapper.parentElement).toBe(screen.getByTestId('filter-chip-group-facet').parentElement?.parentElement);
    expect(wrapper.contains(accessory)).toBe(true);
    expect(screen.getByTestId('filter-chip-group-facet').compareDocumentPosition(accessory)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(chipIds()).toEqual(['filter-chip-inStock', 'filter-chip-featured', 'filter-chip-onSale',
      'filter-chip-category', 'filter-chip-tag', 'filter-chip-brand', 'filter-chip-group-facet']);
  });

  it('(PF1) keeps the in-stock chip when the accessory disappears and returns', () => {
    const props = { value: DEFAULT_PRODUCT_FILTERS, onChange: vi.fn() };
    const accessory = <Text testID="bar-accessory">Saved</Text>;
    const { rerender } = render(<ProductFilterBar {...props} accessory={accessory} />);
    const chip = screen.getByTestId('filter-chip-inStock');
    expect(screen.getByTestId('product-filter-bar-accessory')).toBeTruthy();
    rerender(<ProductFilterBar {...props} accessory={[]} />);
    expect(screen.queryByTestId('product-filter-bar-accessory')).toBeNull();
    expect(screen.getByTestId('filter-chip-inStock')).toBe(chip);
    rerender(<ProductFilterBar {...props} accessory={accessory} />);
    expect(screen.getByTestId('product-filter-bar-accessory')).toBeTruthy();
    expect(screen.getByTestId('filter-chip-inStock')).toBe(chip);
  });

  it('renders the same row for an empty accessory as for an omitted one', () => {
    // React draws nothing for these values anyway: this pins that no wrapper is drawn around an absent accessory.
    const props = { value: DEFAULT_PRODUCT_FILTERS, onChange: vi.fn() };
    const baseline = render(<ProductFilterBar {...props} />);
    const expected = (baseline.container.firstChild as HTMLElement).innerHTML;
    baseline.unmount();
    for (const accessory of [false, null, undefined, '']) {
      const { container, unmount } = render(<ProductFilterBar {...props} accessory={accessory} />);
      expect((container.firstChild as HTMLElement).innerHTML).toBe(expected);
      unmount();
    }
  });

  it('PE1: In Stock draws its edge in the selected fill colour only when on', () => {
    const { rerender } = render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} />);
    const on = renderedClasses(screen.getByTestId('filter-chip-inStock'));
    expect(on).toContain('border-selected');
    expect(on).toContain('bg-selected');
    expect(on).not.toContain('border-primary/30');
    expect(on).not.toContain('bg-primary/10');
    expect(on).not.toContain('border-border');

    rerender(<ProductFilterBar value={{ ...DEFAULT_PRODUCT_FILTERS, inStock: false }} onChange={vi.fn()} />);
    const off = renderedClasses(screen.getByTestId('filter-chip-inStock'));
    expect(off).toContain('border-border');
    expect(off).toContain('bg-card');
    expect(off).not.toContain('border-selected');
  });

  it('toggles a chip into the filters passed out', () => {
    const onChange = vi.fn();
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('filter-chip-onSale'));
    expect(onChange).toHaveBeenLastCalledWith({ inStock: true, featured: false, onSale: true });
    fireEvent.click(screen.getByTestId('filter-chip-inStock'));
    expect(onChange).toHaveBeenLastCalledWith({ inStock: false, featured: false, onSale: false });
  });

  it('calls onTermPress for a term chip', () => {
    const onTermPress = vi.fn();
    const onChange = vi.fn();
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={onChange} onTermPress={onTermPress} />);
    fireEvent.click(screen.getByTestId('filter-chip-brand'));
    expect(onTermPress).toHaveBeenCalledWith('brand');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a term chip with terms picks a term', () => {
    const onChange = withTag();
    expect(screen.getByTestId('filter-chip-tag').textContent).toBe('Tag');
    press('filter-chip-tag');
    press('filter-chip-tag-t2');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('t2');
  });

  it('P1: clearing the picked tag leaves no row selected', () => {
    function Host() {
      const [value, setValue] = useState<string>();
      return <ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()}
        terms={{ tag: { options: TAGS, value, onChange: setValue } }} />;
    }
    render(<><Host /><PortalHost /></>);
    press('filter-chip-tag');
    press('filter-chip-tag-t1');
    press('filter-chip-tag');
    expect(screen.getByTestId('filter-chip-tag-t1').getAttribute('aria-selected')).toBe('true');
    press('filter-chip-tag');
    press('filter-chip-tag-remove');
    press('filter-chip-tag');
    expect(screen.getByTestId('filter-chip-tag-t1').getAttribute('aria-selected')).toBe('false');
    expect(screen.queryByRole('option', { selected: true })).toBeNull();
  });

  it('a picked term shows its name and an x that clears it', () => {
    const onChange = withTag({ value: 't2' });
    expect(screen.getByTestId('filter-chip-tag').textContent).toBe('Organic');
    press('filter-chip-tag-remove');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('terms wins over onTermPress for that chip; the others keep the button', () => {
    const onTermPress = vi.fn();
    withTag({}, onTermPress);
    press('filter-chip-category');
    expect(onTermPress).toHaveBeenCalledExactlyOnceWith('category');
    expect(screen.queryByTestId('filter-chip-tag-remove')).toBeNull();
    press('filter-chip-tag');
    expect(screen.getByTestId('filter-chip-tag-menu')).toBeTruthy();
    expect(onTermPress).toHaveBeenCalledTimes(1);
  });
});

describe('termGroups', () => {
  type Group = ProductTermFilter & { id: string; label: string; searchPlaceholder?: string };
  function groups(colour: Partial<Group> = {}) {
    const COLOUR: Group = { id: '3', label: 'Colour', options: [{ value: 'r', label: 'Red' }, { value: 'b', label: 'Blue' }], onChange: vi.fn(), ...colour };
    const SIZE: Group = { id: '7', label: 'Size', options: [{ value: 's', label: 'Small' }], onChange: vi.fn() };
    render(<><ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} termGroups={[SIZE, COLOUR]} /><PortalHost /></>);
    return { COLOUR, SIZE };
  }

  it('G1: renders the groups after the built-in chips, in the given order', () => {
    groups();
    expect(chipIds()).toEqual(['filter-chip-inStock', 'filter-chip-featured', 'filter-chip-onSale',
      'filter-chip-group-7', 'filter-chip-group-3']);
    expect(screen.getByTestId('filter-chip-group-3').textContent).toBe('Colour');
  });

  it("G2: picking a term calls only that group's onChange", () => {
    const { COLOUR, SIZE } = groups();
    press('filter-chip-group-3');
    press('filter-chip-group-3-b');
    expect(COLOUR.onChange).toHaveBeenCalledExactlyOnceWith('b');
    expect(SIZE.onChange).not.toHaveBeenCalled();
  });

  it('G3: a picked term shows its name and an x that clears it', () => {
    const { COLOUR } = groups({ value: 'r' });
    expect(screen.getByTestId('filter-chip-group-3').textContent).toBe('Red');
    press('filter-chip-group-3-remove');
    expect(COLOUR.onChange).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('G4: the search placeholder defaults to Search <label>, and searchPlaceholder overrides it', () => {
    groups();
    press('filter-chip-group-3');
    expect(screen.getByTestId('filter-chip-group-3-search').getAttribute('placeholder')).toBe('Search Colour');
    cleanup();
    groups({ searchPlaceholder: 'Find a colour' });
    press('filter-chip-group-3');
    expect(screen.getByTestId('filter-chip-group-3-search').getAttribute('placeholder')).toBe('Find a colour');
  });

  it('G5: an empty termGroups renders the built-in chips only', () => {
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} termGroups={[]} />);
    expect(chipIds()).toEqual(['filter-chip-inStock', 'filter-chip-featured', 'filter-chip-onSale']);
  });

  describe('term rows draw v2 checkboxes', () => {
    it('C1: both tag boxes are empty when nothing is picked', () => {
      withTag();
      press('filter-chip-tag');
      for (const id of ['filter-chip-tag-t1-box', 'filter-chip-tag-t2-box']) {
        const box = screen.getByTestId(id);
        const classes = renderedClassName(box)?.split(' ');
        expect(classes).toContain('border-border');
        expect(classes).toContain('bg-card');
        expect(classes).not.toContain('bg-primary');
        expect(box.querySelector('svg')).toBeNull();
      }
    });

    it('C2: only the picked tag is filled and ticked and its label stays the same', () => {
      withTag({ value: 't2' });
      press('filter-chip-tag');
      const picked = screen.getByTestId('filter-chip-tag-t2-box');
      const other = screen.getByTestId('filter-chip-tag-t1-box');
      expect(picked.getAttribute('aria-hidden')).toBe('true');
      expect(other.getAttribute('aria-hidden')).toBe('true');
      const label = within(screen.getByTestId('filter-chip-tag-t2')).getByText('Organic');
      expect(picked.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(renderedClassName(picked)?.split(' ')).toContain('bg-primary');
      expect(renderedClassName(picked)?.split(' ')).toContain('border-primary');
      expect(picked.querySelector('svg')).toBeTruthy();
      expect(renderedClassName(other)?.split(' ')).toContain('bg-card');
      expect(other.querySelector('svg')).toBeNull();
      expect(screen.getByTestId('filter-chip-tag-t2').textContent).toBe('Organic');
    });

    it('C3: only the picked term in a group is filled and ticked', () => {
      groups({ value: 'r' });
      press('filter-chip-group-3');
      const picked = screen.getByTestId('filter-chip-group-3-r-box');
      const other = screen.getByTestId('filter-chip-group-3-b-box');
      expect(renderedClassName(picked)?.split(' ')).toContain('bg-primary');
      expect(picked.querySelector('svg')).toBeTruthy();
      expect(renderedClassName(other)?.split(' ')).toContain('bg-card');
      expect(other.querySelector('svg')).toBeNull();
    });

    it('C4: pressing a tag row still picks it once', () => {
      const onChange = withTag();
      press('filter-chip-tag');
      press('filter-chip-tag-t1');
      expect(onChange).toHaveBeenCalledExactlyOnceWith('t1');
    });
  });

  describe("the term picker search is v2's bordered field", () => {
    it("R1: picker rows are v2's 44 px rows with 12 px side padding", () => {
      withTag();
      press('filter-chip-tag');
      const classes = renderedClassName(screen.getByTestId('filter-chip-tag-t1'))?.split(' ');
      expect(classes).toEqual(expect.arrayContaining(['min-h-11', 'px-3', 'gap-2']));
      expect(classes).not.toContain('px-2');
    });

    it('S1: the blurred tag search sits in a rounded field with a single border', () => {
      withTag();
      press('filter-chip-tag');
      const field = screen.getByTestId('filter-chip-tag-search-field');
      expect(field.contains(screen.getByTestId('filter-chip-tag-search'))).toBe(true);
      const classes = renderedClassName(field)?.split(' ');
      expect(classes).toEqual(expect.arrayContaining(['border', 'border-border', 'rounded-lg', 'px-3', 'h-[46px]', 'm-1']));
      for (const token of ['border-b', 'border-2', 'border-primary', 'px-[11px]']) {
        expect(classes).not.toContain(token);
      }
    });

    it('S2: focus thickens the border and reduces padding until blur', () => {
      withTag();
      press('filter-chip-tag');
      const search = screen.getByTestId('filter-chip-tag-search');
      const field = screen.getByTestId('filter-chip-tag-search-field');
      fireEvent.focus(search);
      const focused = renderedClassName(field)?.split(' ');
      expect(focused).toEqual(expect.arrayContaining(['border-2', 'border-primary', 'px-[11px]', 'h-[46px]']));
      expect(focused).not.toContain('px-3');
      expect(focused).not.toContain('border-border');
      fireEvent.blur(search);
      const blurred = renderedClassName(field)?.split(' ');
      expect(blurred).toEqual(expect.arrayContaining(['border', 'border-border', 'rounded-lg', 'px-3', 'h-[46px]', 'm-1']));
      for (const token of ['border-b', 'border-2', 'border-primary', 'px-[11px]']) {
        expect(blurred).not.toContain(token);
      }
    });

    it('S3: closing the menu resets the search focus', () => {
      withTag();
      press('filter-chip-tag');
      fireEvent.focus(screen.getByTestId('filter-chip-tag-search'));
      press('filter-chip-tag-t1');
      expect(screen.queryByTestId('filter-chip-tag-menu')).toBeNull();
      press('filter-chip-tag');
      const classes = renderedClassName(screen.getByTestId('filter-chip-tag-search-field'))?.split(' ');
      expect(classes).toContain('border-border');
      expect(classes).not.toContain('border-primary');
    });

    it('S5: a press on the field outside the input focuses the input', () => {
      withTag();
      press('filter-chip-tag');
      const field = screen.getByTestId('filter-chip-tag-search-field');
      fireEvent.click(field);
      expect(document.activeElement).toBe(screen.getByTestId('filter-chip-tag-search'));
      expect(renderedClassName(field)?.split(' ')).toEqual(expect.arrayContaining(['border-2', 'border-primary']));
    });

    it('S6: the field adds no tab stop and no role', () => {
      withTag();
      press('filter-chip-tag');
      const field = screen.getByTestId('filter-chip-tag-search-field');
      expect(field.getAttribute('tabindex')).toBe('-1');
      expect(field.getAttribute('role')).toBeNull();
      expect(renderedClassName(screen.getByTestId('filter-chip-tag-search'))?.split(' ')).toContain('self-stretch');
    });

    it('S4: the term group search also sits in a rounded bordered field', () => {
      groups();
      press('filter-chip-group-3');
      const field = screen.getByTestId('filter-chip-group-3-search-field');
      expect(field.contains(screen.getByTestId('filter-chip-group-3-search'))).toBe(true);
      const classes = renderedClassName(field)?.split(' ');
      expect(classes).toContain('rounded-lg');
      expect(classes).toContain('border-border');
    });
  });
});

describe('order', () => {
  const size = { id: '7', label: 'Size', options: [{ value: 's', label: 'Small' }], onChange: vi.fn() };
  const colour = { id: '3', label: 'Colour', options: [{ value: 'r', label: 'Red' }], onChange: vi.fn() };
  const props = { value: DEFAULT_PRODUCT_FILTERS, onChange: vi.fn(), onTermPress: vi.fn(), termGroups: [size, colour] };

  it("O1: without order the chips come first, then the groups (today's order)", () => {
    render(<ProductFilterBar {...props} />);
    expect(chipIds()).toEqual(['filter-chip-inStock', 'filter-chip-featured', 'filter-chip-onSale',
      'filter-chip-category', 'filter-chip-tag', 'filter-chip-brand', 'filter-chip-group-7', 'filter-chip-group-3']);
  });

  it('O2: an order interleaves groups and chips', () => {
    render(<ProductFilterBar {...props} chips={['inStock', 'onSale', 'category']} order={['category', '3', 'inStock', '7']} />);
    expect(chipIds()).toEqual(['filter-chip-category', 'filter-chip-group-3', 'filter-chip-inStock',
      'filter-chip-group-7', 'filter-chip-onSale']);
  });

  it("O3: unlisted pills keep today's order after the listed ones; unknown ids are ignored", () => {
    render(<ProductFilterBar {...props} order={['3', 'missing', 'featured']} />);
    expect(chipIds()).toEqual(['filter-chip-group-3', 'filter-chip-featured', 'filter-chip-inStock', 'filter-chip-onSale',
      'filter-chip-category', 'filter-chip-tag', 'filter-chip-brand', 'filter-chip-group-7']);
  });

  it('O4: order does not show a pill that chips or termGroups leave out', () => {
    render(<ProductFilterBar {...props} chips={['inStock']} termGroups={[size]} order={['onSale', '3', '7', 'inStock']} />);
    expect(chipIds()).toEqual(['filter-chip-group-7', 'filter-chip-inStock']);
  });

  it('O5: a group moved before a chip keeps its own menu, and the accessory stays last', () => {
    const chip = [{ key: 'hide', label: 'Hide chip', onSelect: vi.fn() }];
    const group = [{ key: 'hide', label: 'Hide group', onSelect: vi.fn() }];
    const bar = (order: readonly string[]) => <><ProductFilterBar {...props} chips={['inStock']} termGroups={[size]}
      order={order} chipMenu={() => chip} groupMenu={() => group} accessory={<Text testID="acc">Saved</Text>} /><PortalHost /></>;
    const { rerender } = render(bar(['inStock', '7']));
    rerender(bar(['7', 'inStock']));
    expect(chipIds()).toEqual(['filter-chip-group-7', 'filter-chip-inStock']);
    fireEvent.contextMenu(screen.getByTestId('filter-chip-group-7'));
    expect(screen.getByTestId('chip-menu-group-7')).toBeTruthy();
    press('chip-menu-group-7-hide');
    expect(group[0].onSelect).toHaveBeenCalledTimes(1);
    expect(chip[0].onSelect).not.toHaveBeenCalled();
    const accessory = screen.getByTestId('product-filter-bar-accessory');
    expect(screen.getByTestId('filter-chip-inStock').compareDocumentPosition(accessory)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(accessory.parentElement?.lastElementChild).toBe(accessory);
  });

  it('O6: at variations level the dimmed pills follow the order too', () => {
    render(<ProductFilterBar {...props} level="variations" chips={['inStock', 'onSale']} termGroups={[size]}
      order={['7', 'onSale', 'inStock']} />);
    expect(chipIds()).toEqual(['filter-chip-group-7', 'filter-chip-onSale', 'filter-chip-inStock']);
  });

  it('O7: an id that names both a chip and a group places both, the chip first', () => {
    render(<ProductFilterBar {...props} chips={['inStock', 'tag']}
      termGroups={[size, { id: 'tag', label: 'Tags', options: [{ value: 'w', label: 'Winter' }], onChange: vi.fn() }]}
      order={['tag', '7', 'inStock']} />);
    expect(chipIds()).toEqual(['filter-chip-tag', 'filter-chip-group-tag', 'filter-chip-group-7', 'filter-chip-inStock']);
  });
});

describe('level="variations"', () => {
  const termGroups = [{ id: 'colour', label: 'Colour', options: [], onChange: vi.fn() }];

  it('FB-PL1: the dimmed term pills read Tag and Brand', () => {
    render(<ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} onTermPress={vi.fn()} />);
    expect(screen.getByTestId('filter-chip-tag').textContent).toBe('Tag');
    expect(screen.getByTestId('filter-chip-brand').textContent).toBe('Brand');
  });

  it('LV1: every pill but In Stock is dimmed and aria-disabled', () => {
    render(<ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} onTermPress={vi.fn()} termGroups={termGroups} />);
    for (const id of ['featured', 'onSale', 'category', 'tag', 'brand', 'group-colour']) {
      const chip = screen.getByTestId(`filter-chip-${id}`);
      expect(chip.getAttribute('aria-disabled')).toBe('true');
      expect(renderedClassName(chip)?.split(' ')).toContain('opacity-45');
    }
    const stock = screen.getByTestId('filter-chip-inStock');
    expect(stock.getAttribute('aria-disabled')).not.toBe('true');
    expect(renderedClassName(stock)?.split(' ')).not.toContain('opacity-45');
  });

  it('LV2: a dimmed pill does nothing; In Stock still toggles', () => {
    const onChange = vi.fn();
    const onTermPress = vi.fn();
    render(<><ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={onChange} onTermPress={onTermPress} termGroups={termGroups} /><PortalHost /></>);
    press('filter-chip-featured');
    press('filter-chip-tag');
    press('filter-chip-group-colour');
    expect(onChange).not.toHaveBeenCalled();
    expect(onTermPress).not.toHaveBeenCalled();
    expect(screen.queryByTestId('filter-chip-group-colour-menu')).toBeNull();
    press('filter-chip-inStock');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_PRODUCT_FILTERS, inStock: false });
  });

  it('LV3: a dimmed term pill shows its picked label with no clear and no chip menu', () => {
    render(<><ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()}
      terms={{ tag: { options: TAGS, value: 't1', onChange: vi.fn() } }} chipMenu={() => [{ key: 'hide', label: 'Hide', onSelect: vi.fn() }]} /><PortalHost /></>);
    const tag = screen.getByTestId('filter-chip-tag');
    expect(tag.textContent).toBe('Summer');
    expect(screen.queryByTestId('filter-chip-tag-remove')).toBeNull();
    fireEvent.contextMenu(tag);
    expect(screen.queryByTestId('chip-menu-tag')).toBeNull();
  });

  it("LV4: the reason is the pill's description", () => {
    render(<ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} />);
    const id = screen.getByTestId('filter-chip-featured').getAttribute('aria-describedby');
    expect(id && document.getElementById(id)?.textContent).toBe('A product filter; not used inside a product’s variations.');
  });

  it('LV6: dimmed toggles keep their pressed state and all dimmed pills show the default cursor', () => {
    render(<ProductFilterBar level="variations" value={{ ...DEFAULT_PRODUCT_FILTERS, featured: true }}
      onChange={vi.fn()} onTermPress={vi.fn()} termGroups={termGroups} />);
    const featured = screen.getByTestId('filter-chip-featured');
    expect(featured.getAttribute('aria-pressed')).toBe('true');
    expect(featured.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('filter-chip-onSale').getAttribute('aria-pressed')).toBe('false');
    for (const id of ['featured', 'onSale', 'category', 'tag', 'brand', 'group-colour']) {
      const chip = screen.getByTestId(`filter-chip-${id}`);
      expect(chip.hasAttribute('disabled')).toBe(false);
      expect(chip.style.cursor).toBe('default');
    }
    expect(screen.getByTestId('filter-chip-inStock').style.cursor).not.toBe('default');
  });

  it('LV5: at the default level no pill is dimmed', () => {
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} onTermPress={vi.fn()} termGroups={termGroups} />);
    for (const chip of screen.getAllByTestId(/^filter-chip-/)) expect(chip.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('A1: the accessory is wrapped dimmed and inert', () => {
    render(<ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()}
      accessory={<button data-testid="bar-accessory">Saved</button>} />);
    const wrapper = screen.getByTestId('product-filter-bar-accessory');
    expect(within(wrapper).getByTestId('bar-accessory')).toBeTruthy();
    expect(wrapper.getAttribute('inert')).toBe('');
    expect(wrapper.getAttribute('aria-disabled')).toBe('true');
    expect(renderedClassName(wrapper)?.split(' ')).toContain('opacity-45');
  });

  it('A2: at products level the accessory wrapper is live', () => {
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()}
      accessory={<button data-testid="bar-accessory">Saved</button>} />);
    const wrapper = screen.getByTestId('product-filter-bar-accessory');
    expect(within(wrapper).getByTestId('bar-accessory')).toBeTruthy();
    expect(wrapper.hasAttribute('inert')).toBe(false);
    expect(wrapper.getAttribute('aria-disabled')).not.toBe('true');
    expect(renderedClassName(wrapper)?.split(' ')).not.toContain('opacity-45');
  });

  it('A3: an empty accessory draws no wrapper in variations', () => {
    for (const accessory of [false, null, '']) {
      const { unmount } = render(<ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} accessory={accessory} />);
      expect(screen.queryByTestId('product-filter-bar-accessory')).toBeNull();
      unmount();
    }
  });

  it('A4: the accessory keeps its state and is mounted once across a drill in and out', () => {
    const mounts = vi.fn();
    function Stateful() {
      const [on, setOn] = useState(false);
      useEffect(() => { mounts(); }, []);
      return <button data-testid="acc" aria-pressed={on} onClick={() => setOn((v) => !v)}>Saved</button>;
    }
    const accessory = <Stateful />;
    const view = render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} accessory={accessory} />);
    fireEvent.click(screen.getByTestId('acc'));
    expect(screen.getByTestId('acc').getAttribute('aria-pressed')).toBe('true');
    view.rerender(<ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} accessory={accessory} />);
    expect(screen.getByTestId('acc').getAttribute('aria-pressed')).toBe('true');
    view.rerender(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} accessory={accessory} />);
    expect(screen.getByTestId('acc').getAttribute('aria-pressed')).toBe('true');
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('A5: Back removes inert from the wrapper', () => {
    const accessory = <button data-testid="bar-accessory">Saved</button>;
    const view = render(<ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} accessory={accessory} />);
    const wrapper = screen.getByTestId('product-filter-bar-accessory');
    expect(wrapper.hasAttribute('inert')).toBe(true);
    view.rerender(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} accessory={accessory} />);
    expect(screen.getByTestId('product-filter-bar-accessory')).toBe(wrapper);
    expect(wrapper.hasAttribute('inert')).toBe(false);
    expect(wrapper.getAttribute('aria-disabled')).not.toBe('true');
  });
});

describe('wrapping and chip icons', () => {
  const props = { value: DEFAULT_PRODUCT_FILTERS, onChange: vi.fn(), onTermPress: vi.fn() };
  const ids = ['filter-chip-inStock', 'filter-chip-featured', 'filter-chip-onSale', 'filter-chip-category', 'filter-chip-tag', 'filter-chip-brand'];

  it('W1: puts all chips directly in the wrapping row', () => {
    render(<ProductFilterBar {...props} wrap />);
    const root = screen.getByTestId('product-filter-bar');
    expect(renderedClassName(root)?.split(' ')).toContain('flex-wrap');
    for (const id of ids) expect(screen.getByTestId(id).parentElement).toBe(root);
  });

  it('W2: keeps the scroll content container and chip ids by default', () => {
    render(<ProductFilterBar {...props} />);
    const root = screen.getByTestId('product-filter-bar');
    const first = screen.getByTestId(ids[0]);
    expect(root.contains(first)).toBe(true);
    expect(first.parentElement).not.toBe(root);
    expect(chipIds()).toEqual(ids);
  });

  it('W3: keeps the accessory after the last wrapped chip', () => {
    render(<ProductFilterBar {...props} wrap accessory={<span>Saved</span>} />);
    const wrapper = screen.getByTestId('product-filter-bar-accessory');
    expect(screen.getByTestId('filter-chip-brand').nextElementSibling).toBe(wrapper);
    expect(within(wrapper).getByText('Saved')).toBeTruthy();
    expect(renderedClassName(wrapper)?.split(' ')).toContain('flex-wrap');
  });

  it('I1: draws only the supplied toggle glyph, before the label', () => {
    render(<ProductFilterBar {...props} chipIcon={(chip) => chip === 'inStock' ? <span data-testid="glyph-store" /> : null} />);
    const icon = screen.getByTestId('chip-icon-inStock');
    expect(screen.getByTestId('filter-chip-inStock').contains(icon)).toBe(true);
    expect(icon.contains(screen.getByTestId('glyph-store'))).toBe(true);
    expect(icon.compareDocumentPosition(screen.getByText('In Stock'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getAllByTestId(/^chip-icon-/)).toEqual([icon]);
  });

  it('I2: omits icon wrappers for missing or null glyphs', () => {
    const { rerender } = render(<ProductFilterBar {...props} />);
    expect(screen.queryAllByTestId(/^chip-icon-/)).toHaveLength(0);
    rerender(<ProductFilterBar {...props} chipIcon={() => null} />);
    expect(screen.queryAllByTestId(/^chip-icon-/)).toHaveLength(0);
  });

  it('I3: draws the glyph before the picker label and still picks a term', () => {
    const onChange = vi.fn();
    render(<><ProductFilterBar {...props} terms={{ category: { options: [{ value: 'tea', label: 'Tea' }], onChange } }}
      chipIcon={(chip) => chip === 'category' ? <span /> : null} /><PortalHost /></>);
    const icon = screen.getByTestId('chip-icon-category');
    expect(screen.getByTestId('filter-chip-category').contains(icon)).toBe(true);
    expect(icon.compareDocumentPosition(screen.getByText('Category'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    press('filter-chip-category');
    press('filter-chip-category-tea');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('tea');
  });

  it('I4: draws a glyph in an onTermPress chip', () => {
    render(<ProductFilterBar {...props} chipIcon={(chip) => chip === 'tag' ? <span /> : null} />);
    expect(screen.getByTestId('filter-chip-tag').contains(screen.getByTestId('chip-icon-tag'))).toBe(true);
  });

  it('I5: glyphs leave the chip ids unchanged', () => {
    render(<ProductFilterBar {...props} chipIcon={() => <span />} />);
    expect(chipIds()).toEqual(ids);
  });

  it('I6: keeps the glyph out of the chip\'s accessible name', () => {
    render(<ProductFilterBar {...props} chipIcon={(chip) => chip === 'inStock' ? <span aria-label="Store" data-testid="glyph-labelled" /> : null} />);
    expect(screen.getByRole('button', { name: 'In Stock' })).toBeTruthy();
    expect(screen.getByTestId('chip-icon-inStock')).toBeTruthy();
  });
});

describe('groupIcon', () => {
  const termGroups = [
    { id: 'brand', label: 'Brand', options: [{ value: 'acme', label: 'Acme' }], onChange: vi.fn() },
    { id: 'colour', label: 'Colour', options: [{ value: 'blue', label: 'Blue' }], onChange: vi.fn() },
  ];
  const props = { value: DEFAULT_PRODUCT_FILTERS, onChange: vi.fn(), termGroups };

  it('G1: draws only the supplied group glyph, before the label', () => {
    render(<ProductFilterBar {...props} groupIcon={(id) => id === 'brand' ? <span data-testid="glyph-folder" /> : null} />);
    const icon = screen.getByTestId('chip-icon-group-brand');
    expect(screen.getByTestId('filter-chip-group-brand').contains(icon)).toBe(true);
    expect(icon.contains(screen.getByTestId('glyph-folder'))).toBe(true);
    expect(icon.compareDocumentPosition(screen.getByText('Brand'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByTestId('chip-icon-group-colour')).toBeNull();
  });

  it('G2: omits group icon wrappers for missing or null glyphs', () => {
    const { rerender } = render(<ProductFilterBar {...props} />);
    expect(screen.queryAllByTestId(/^chip-icon-group-/)).toHaveLength(0);
    rerender(<ProductFilterBar {...props} groupIcon={() => null} />);
    expect(screen.queryAllByTestId(/^chip-icon-group-/)).toHaveLength(0);
  });

  it('G3: still picks a term from a group with a glyph', () => {
    render(<><ProductFilterBar {...props} groupIcon={() => <span />} /><PortalHost /></>);
    press('filter-chip-group-brand');
    press('filter-chip-group-brand-acme');
    expect(termGroups[0].onChange).toHaveBeenCalledExactlyOnceWith('acme');
  });

  it('G4: keeps built-in chip and group glyphs separate', () => {
    const { rerender } = render(<ProductFilterBar {...props} onTermPress={vi.fn()} groupIcon={() => <span />}
      terms={{ category: { options: [{ value: 'tea', label: 'Tea' }], onChange: vi.fn() } }} />);
    expect(screen.queryAllByTestId(/^chip-icon-(?!group-)/)).toHaveLength(0);
    rerender(<ProductFilterBar {...props} chipIcon={() => <span />} />);
    expect(screen.queryAllByTestId(/^chip-icon-group-/)).toHaveLength(0);
  });

  it('G5: keeps the glyph out of the group pill\'s accessible name', () => {
    render(<ProductFilterBar {...props} groupIcon={() => <span aria-label="Folder" />} />);
    expect(screen.getByRole('button', { name: 'Brand' })).toBe(screen.getByTestId('filter-chip-group-brand'));
    expect(screen.getByTestId('chip-icon-group-brand')).toBeTruthy();
  });

  it('G7: draws the group glyph in selected ink once the group has a pick', () => {
    const { unmount } = render(<ProductFilterBar {...props} groupIcon={() => <span />} />);
    const unpicked = renderedClassName(screen.getByTestId('chip-icon-group-brand'))?.split(' ');
    expect(unpicked).toContain('text-foreground');
    expect(unpicked).not.toContain('text-selected-foreground');
    unmount();

    const pickedGroups = termGroups.map((group) => group.id === 'brand' ? { ...group, value: 'acme' } : group);
    render(<ProductFilterBar {...props} termGroups={pickedGroups} groupIcon={() => <span />} />);
    const picked = renderedClassName(screen.getByTestId('chip-icon-group-brand'))?.split(' ');
    expect(picked).toContain('text-selected-foreground');
    expect(picked).not.toContain('text-primary');
    expect(picked).not.toContain('text-foreground');
  });
});

// #1882b: on web an icon's own class beats the colour it would inherit from its parent, so the pill's X carries its colour.
describe('filter pill remove X colour', () => {
  it("the picked term's X draws in text-selected-foreground", () => {
    withTag({ value: 't2' });
    const svg = screen.getByTestId('filter-chip-tag-remove').querySelector('svg');
    expect((svg?.getAttribute('class') ?? '').split(/\s+/)).toContain('text-selected-foreground');
  });
});

describe('FILTER-PILL-CLEAR-X: v2 chip clear cell and glyph size', () => {
  it('gives the picked tag a 44 px clear cell that cancels the end padding', () => {
    withTag({ value: 't2' });
    const classes = renderedClassName(screen.getByTestId('filter-chip-tag-remove'))?.split(' ');
    expect(classes).toContain('min-w-11');
    expect(classes).toContain('-mr-3');
    expect(classes).not.toContain('min-w-8');
  });

  it('draws a 16 px X in the picked tag', () => {
    withTag({ value: 't2' });
    const svg = screen.getByTestId('filter-chip-tag-remove').querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('16');
    expect(svg?.getAttribute('height')).toBe('16');
  });

  it('draws a 16 px X when In Stock is on', () => {
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} onTermPress={vi.fn()} />);
    const svg = screen.getByTestId('filter-chip-inStock').querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('16');
  });
});

describe('chip menu', () => {
  type Item = { key: string; label: string; onSelect: () => void; destructive?: boolean };
  const items = (): Item[] => [{ key: 'hide', label: 'Hide from bar', onSelect: vi.fn() }, { key: 'customise', label: 'Customise filter bar', onSelect: vi.fn() }];
  const rightClick = (testID: string) => fireEvent.contextMenu(screen.getByTestId(testID));
  const menuIds = () => screen.queryAllByTestId(/^chip-menu-/);
  function bar(props: Partial<Parameters<typeof ProductFilterBar>[0]> = {}) {
    const onChange = vi.fn();
    render(<><ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={onChange} {...props} /><PortalHost /></>);
    return onChange;
  }

  it('M1: a right-click opens the chip\'s menu; an item calls its own onSelect and not onChange', () => {
    const featured = items();
    const onChange = bar({ chipMenu: (chip) => (chip === 'featured' ? featured : []) });
    rightClick('filter-chip-featured');
    const menu = screen.getByTestId('chip-menu-featured');
    expect(menu.textContent).toContain('Hide from bar');
    expect(menu.textContent).toContain('Customise filter bar');
    press('chip-menu-featured-hide');
    expect(featured[0].onSelect).toHaveBeenCalledTimes(1);
    expect(featured[1].onSelect).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('M2: the right-click is prevented (no browser menu)', () => {
    bar({ chipMenu: items });
    expect(rightClick('filter-chip-featured')).toBe(false);
  });

  it('M3: a plain press still toggles the chip and opens no menu', () => {
    const onChange = bar({ chipMenu: items });
    press('filter-chip-featured');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_PRODUCT_FILTERS, featured: true });
    expect(screen.queryByTestId('chip-menu-featured')).toBeNull();
  });

  it('M4: a right-click on a term chip opens its menu, not its picker', () => {
    bar({ chipMenu: items, terms: { tag: { options: TAGS, onChange: vi.fn() } } });
    rightClick('filter-chip-tag');
    expect(screen.getByTestId('chip-menu-tag')).toBeTruthy();
    expect(screen.queryByTestId('filter-chip-tag-menu')).toBeNull();
  });

  it('M5: groupMenu gives a term group pill its menu, keyed by the group id', () => {
    const groupMenu = vi.fn(items);
    bar({ groupMenu, termGroups: [{ id: 'brand', label: 'Brand', options: [{ value: 'a', label: 'Acme' }], onChange: vi.fn() }] });
    rightClick('filter-chip-group-brand');
    expect(screen.getByTestId('chip-menu-group-brand')).toBeTruthy();
    expect(screen.queryByTestId('filter-chip-group-brand-menu')).toBeNull();
    expect(groupMenu).toHaveBeenCalledWith('brand');
  });

  it('M6: without chipMenu or groupMenu a right-click opens nothing and is not prevented', () => {
    bar({ onTermPress: vi.fn() });
    expect(rightClick('filter-chip-featured')).toBe(true);
    expect(menuIds()).toEqual([]);
    expect(chipIds()).toEqual(['filter-chip-inStock', 'filter-chip-featured', 'filter-chip-onSale',
      'filter-chip-category', 'filter-chip-tag', 'filter-chip-brand']);
  });

  it('M7: an empty array gives that chip no menu; the others keep theirs', () => {
    bar({ chipMenu: (chip) => (chip === 'featured' ? [] : items()) });
    expect(rightClick('filter-chip-featured')).toBe(true);
    expect(menuIds()).toEqual([]);
    expect(rightClick('filter-chip-inStock')).toBe(false);
    expect(screen.getByTestId('chip-menu-inStock')).toBeTruthy();
  });

  it('M8: a destructive item draws in text-destructive, after a separator when it follows a plain item', () => {
    bar({ chipMenu: () => [...items(), { key: 'remove', label: 'Remove from bar', onSelect: vi.fn(), destructive: true }] });
    rightClick('filter-chip-featured');
    expect(renderedClassName(screen.getByText('Remove from bar'))?.split(' ')).toContain('text-destructive');
    expect(renderedClassName(screen.getByText('Hide from bar'))?.split(' ')).not.toContain('text-destructive');
    const separators = within(screen.getByTestId('chip-menu-featured')).getAllByRole('separator');
    expect(separators).toHaveLength(1);
    expect(separators[0].compareDocumentPosition(screen.getByTestId('chip-menu-featured-remove'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByTestId('chip-menu-featured-customise').compareDocumentPosition(separators[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('M10: a press on the scrim closes the menu without toggling the chip or calling an item', () => {
    const inStock = items();
    const onChange = bar({ chipMenu: (chip) => (chip === 'inStock' ? inStock : []) });
    const pressed = screen.getByTestId('filter-chip-inStock').getAttribute('aria-pressed');
    rightClick('filter-chip-inStock');
    expect(screen.getByTestId('chip-menu-inStock')).toBeTruthy();
    press('chip-scrim-inStock');
    expect(screen.queryByTestId('chip-menu-inStock')).toBeNull();
    expect(screen.getByTestId('filter-chip-inStock').getAttribute('aria-pressed')).toBe(pressed);
    expect(inStock[0].onSelect).not.toHaveBeenCalled();
    expect(inStock[1].onSelect).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('M11: a chip with no menu draws no scrim', () => {
    bar({ chipMenu: () => [] });
    expect(rightClick('filter-chip-inStock')).toBe(true);
    expect(screen.queryAllByTestId(/^chip-scrim-/)).toEqual([]);
    cleanup();
    bar({ onTermPress: vi.fn() });
    rightClick('filter-chip-inStock');
    expect(screen.queryAllByTestId(/^chip-scrim-/)).toEqual([]);
  });

  it('M7: Shift+F10 and the Menu key open a toggle chip menu, while F10 alone does nothing', () => {
    bar({ chipMenu: items });
    const chip = screen.getByTestId('filter-chip-featured');
    expect(fireEvent.keyDown(chip, { key: 'F10' })).toBe(true);
    expect(menuIds()).toEqual([]);
    expect(fireEvent.keyDown(chip, { key: 'F10', shiftKey: true })).toBe(false);
    expect(screen.getByTestId('chip-menu-featured')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('chip-menu-featured')).toBeNull();
    expect(fireEvent.keyDown(chip, { key: 'ContextMenu' })).toBe(false);
    expect(screen.getByTestId('chip-menu-featured')).toBeTruthy();
  });

  it('M8: menu keys open the term and group menus and leave their pickers closed', () => {
    bar({ chipMenu: items, groupMenu: items, terms: { tag: { options: TAGS, onChange: vi.fn() } },
      termGroups: [{ id: 'brand', label: 'Brand', options: [], onChange: vi.fn() }] });
    expect(fireEvent.keyDown(screen.getByTestId('filter-chip-tag'), { key: 'F10', shiftKey: true })).toBe(false);
    expect(screen.getByTestId('chip-menu-tag')).toBeTruthy();
    expect(screen.queryByTestId('filter-chip-tag-menu')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(fireEvent.keyDown(screen.getByTestId('filter-chip-group-brand'), { key: 'ContextMenu' })).toBe(false);
    expect(screen.getByTestId('chip-menu-group-brand')).toBeTruthy();
    expect(screen.queryByTestId('filter-chip-group-brand-menu')).toBeNull();
  });

  it('M9: chips and group pills offer one screen-reader action per menu item', () => {
    const featured = items();
    const brand = items();
    const onChange = bar({ chipMenu: (chip) => chip === 'featured' ? featured : items(), groupMenu: () => brand,
      terms: { tag: { options: TAGS, onChange: vi.fn() } },
      termGroups: [{ id: 'brand', label: 'Brand', options: [], onChange: vi.fn() }] });
    const actions = [
      { name: 'menu:hide', label: 'Hide from bar' },
      { name: 'menu:customise', label: 'Customise filter bar' },
    ];
    const toggle = screen.getByTestId('filter-chip-featured');
    expect(renderedProp(toggle, 'accessibilityActions')).toEqual(actions);
    const action = renderedProp(toggle, 'onAccessibilityAction') as
      (event: { nativeEvent: { actionName: string } }) => void;
    expect(action).toBeTypeOf('function');
    for (const id of ['filter-chip-tag', 'filter-chip-group-brand']) {
      const chip = screen.getByTestId(id);
      const trigger = findFiber(chip, (fiber) => fiber.type === ComboboxTrigger);
      expect(trigger).toBeDefined();
      expect(trigger?.memoizedProps?.accessibilityActions).toEqual(actions);
      const triggerAction = trigger?.memoizedProps?.onAccessibilityAction as typeof action;
      expect(triggerAction).toBeTypeOf('function');
      if (id === 'filter-chip-group-brand') {
        triggerAction({ nativeEvent: { actionName: 'menu:hide' } });
        expect(brand[0].onSelect).toHaveBeenCalledTimes(1);
      }
    }
    action({ nativeEvent: { actionName: 'menu:customise' } });
    expect(featured[0].onSelect).not.toHaveBeenCalled();
    expect(featured[1].onSelect).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    action({ nativeEvent: { actionName: 'activate' } });
    expect(featured[0].onSelect).not.toHaveBeenCalled();
    expect(featured[1].onSelect).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('M10: chips without menus ignore Shift+F10 and offer no menu actions', () => {
    bar({ terms: { tag: { options: TAGS, onChange: vi.fn() } } });
    for (const id of ['filter-chip-featured', 'filter-chip-tag']) {
      const chip = screen.getByTestId(id);
      expect(fireEvent.keyDown(chip, { key: 'F10', shiftKey: true })).toBe(true);
      expect(menuIds()).toEqual([]);
      expect(renderedProp(chip, 'accessibilityActions')).toBeUndefined();
      if (id === 'filter-chip-tag') {
        const trigger = findFiber(chip, (fiber) => fiber.type === ComboboxTrigger);
        expect(trigger).toBeDefined();
        expect(trigger?.memoizedProps?.accessibilityActions).toBeUndefined();
        expect(trigger?.memoizedProps?.onKeyDown).toBeUndefined();
      }
    }
  });
});

describe('FILTER-TEXT-BASE: pill labels and picker rows are text-base (14 px), as v2', () => {
  const textClasses = (node: Element) =>
    String(findFiber(node, (fiber) => fiber.type === Text)?.memoizedProps?.className).split(' ');
  const isBase = (node: Element) => {
    const classes = textClasses(node);
    expect(classes).toContain('text-base');
    expect(classes).not.toContain('text-sm');
  };

  it('a toggle pill label', () => {
    render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} />);
    isBase(within(screen.getByTestId('filter-chip-featured')).getByText('Featured'));
  });

  it("PI1: an on pill's label is text-selected-foreground and an off pill's is text-foreground", () => {
    const { rerender } = render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} />);
    const on = textClasses(within(screen.getByTestId('filter-chip-inStock')).getByText('In Stock'));
    expect(on).toContain('text-selected-foreground');

    rerender(<ProductFilterBar value={{ ...DEFAULT_PRODUCT_FILTERS, inStock: false }} onChange={vi.fn()} />);
    const off = textClasses(within(screen.getByTestId('filter-chip-inStock')).getByText('In Stock'));
    expect(off).toContain('text-foreground');
    expect(off).not.toContain('text-selected-foreground');
  });

  it('a Chip label and a ComboboxPill option row', () => {
    withTag();
    isBase(within(screen.getByTestId('filter-chip-tag')).getByText('Tag'));
    press('filter-chip-tag');
    isBase(within(screen.getByTestId('filter-chip-tag-t1')).getByText('Summer'));
  });

  it('a dimmed pill label', () => {
    render(<ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} onTermPress={vi.fn()} />);
    isBase(within(screen.getByTestId('filter-chip-featured')).getByText('Featured'));
  });
});

describe('SELECTED-INK-UNIT-PINS: selected ink on the term Chip label and the In Stock X', () => {
  const textClasses = (node: Element) =>
    String(findFiber(node, (fiber) => fiber.type === Text)?.memoizedProps?.className).split(' ');

  it('SI1: a picked term pill\'s Chip label is text-selected-foreground; an unpicked one is text-foreground', () => {
    withTag({ value: 't2' });
    const picked = textClasses(within(screen.getByTestId('filter-chip-tag')).getByText('Organic'));
    expect(picked).toContain('text-selected-foreground');
    expect(picked).not.toContain('text-primary');
    expect(picked).not.toContain('text-foreground');

    cleanup();
    withTag();
    const unpicked = textClasses(within(screen.getByTestId('filter-chip-tag')).getByText('Tag'));
    expect(unpicked).toContain('text-foreground');
    expect(unpicked).not.toContain('text-selected-foreground');
  });

  it('SI2: the on In Stock pill draws its X in text-selected-foreground; the off pill draws no X', () => {
    const { rerender } = render(<ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} />);
    const svg = screen.getByTestId('filter-chip-inStock').querySelector('svg');
    const classes = (svg?.getAttribute('class') ?? '').split(/\s+/);
    expect(classes).toContain('text-selected-foreground');
    expect(classes).not.toContain('text-primary');
    expect(classes).not.toContain('text-foreground');
    expect(classes).not.toContain('text-primary-foreground');

    rerender(<ProductFilterBar value={{ ...DEFAULT_PRODUCT_FILTERS, inStock: false }} onChange={vi.fn()} />);
    expect(screen.getByTestId('filter-chip-inStock').querySelector('svg')).toBeNull();
  });

  it("SI3: a dimmed pill's label is text-selected-foreground when on and text-foreground when off", () => {
    const { rerender } = render(
      <ProductFilterBar level="variations" value={{ ...DEFAULT_PRODUCT_FILTERS, featured: true }} onChange={vi.fn()} />
    );
    const on = textClasses(within(screen.getByTestId('filter-chip-featured')).getByText('Featured'));
    expect(on).toContain('text-selected-foreground');
    expect(on).not.toContain('text-primary');
    expect(on).not.toContain('text-foreground');
    expect(screen.getByTestId('filter-chip-featured').getAttribute('aria-disabled')).toBe('true');

    rerender(<ProductFilterBar level="variations" value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()} />);
    const off = textClasses(within(screen.getByTestId('filter-chip-featured')).getByText('Featured'));
    expect(off).toContain('text-foreground');
    expect(off).not.toContain('text-selected-foreground');
  });
});
