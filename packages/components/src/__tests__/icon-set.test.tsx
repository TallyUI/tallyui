import { render } from '@testing-library/react';
import type { SvgProps } from 'react-native-svg';
import { expect, it } from 'vitest';
import {
  ActivityHeartbeatIcon, AlertCircleIcon, AlertTriangleIcon, CalendarIcon, CashRegisterIcon, ChartLineIcon, CheckIcon,
  ChevronDownIcon, ChevronRightIcon, DiscountIcon, GiftIcon, GlobeIcon, GripIcon, HelpIcon, InfoCircleIcon, MessageQuestionIcon,
  PlusIcon, PrinterIcon, ReceiptIcon, ScanIcon, SearchIcon, SettingsIcon, ShoppingCartIcon, UserIcon, UsersIcon,
  WordpressIcon, XIcon, createSvgIcon, ICON_NAMES, IconSetProvider, type IconSet,
} from '../ui';
import { BanknoteIcon } from '../ui/icon/banknote-icon';
import { CategoryIcon } from '../ui/icon/category-icon';
import { ChevronLeftIcon } from '../ui/icon/chevron-left-icon';
import { ChevronUpIcon } from '../ui/icon/chevron-up-icon';
import { CopyIcon } from '../ui/icon/copy-icon';
import { CreditCardIcon } from '../ui/icon/credit-card-icon';
import { MapPinIcon } from '../ui/icon/map-pin-icon';
import { MenuIcon } from '../ui/icon/menu-icon';
import { PencilIcon } from '../ui/icon/pencil-icon';
import { StickyNoteIcon } from '../ui/icon/sticky-note-icon';
import { ViewGridIcon } from '../ui/icon/view-grid-icon';
import { ViewListIcon } from '../ui/icon/view-list-icon';

const glyph = (name: string) => (props: SvgProps) => (
  <svg data-glyph={name} data-has-stroke-width={String('strokeWidth' in props)} data-has-color={String('color' in props)} {...(props as object)} />
);
const full = Object.fromEntries(ICON_NAMES.map((name) => [name, glyph(name)])) as IconSet;

it('without a provider every glyph draws its own drawing', () => {
  const { container } = render(<SearchIcon />);
  expect(container.querySelector('svg circle')?.getAttribute('r')).toBe('7');
  expect(container.querySelector('[data-glyph]')).toBeNull();
});

it("under a provider each built-in glyph draws its set's component for its name", () => {
  const pairs = [
    [ActivityHeartbeatIcon, 'health'], [AlertCircleIcon, 'alert'], [AlertTriangleIcon, 'warning'],
    [BanknoteIcon, 'cash'], [CalendarIcon, 'calendar'], [CashRegisterIcon, 'register'], [CategoryIcon, 'category'], [ChartLineIcon, 'reports'],
    [CheckIcon, 'check'], [ChevronDownIcon, 'chevronDown'], [ChevronLeftIcon, 'chevronLeft'],
    [ChevronRightIcon, 'chevronRight'], [ChevronUpIcon, 'chevronUp'], [CopyIcon, 'copy'], [CreditCardIcon, 'card'], [DiscountIcon, 'discount'], [GiftIcon, 'gift'],
    [GlobeIcon, 'globe'], [GripIcon, 'dragHandle'], [HelpIcon, 'help'], [InfoCircleIcon, 'info'], [MapPinIcon, 'address'], [MenuIcon, 'menu'],
    [MessageQuestionIcon, 'support'], [PencilIcon, 'edit'], [PlusIcon, 'plus'], [PrinterIcon, 'print'],
    [ReceiptIcon, 'receipt'], [ScanIcon, 'scan'], [SearchIcon, 'search'], [SettingsIcon, 'settings'],
    [ShoppingCartIcon, 'cart'], [StickyNoteIcon, 'note'], [UserIcon, 'customer'], [UsersIcon, 'customers'],
    [ViewGridIcon, 'viewGrid'], [ViewListIcon, 'viewList'], [WordpressIcon, 'wordpress'], [XIcon, 'close'],
  ] as const;
  for (const [Component, name] of pairs) {
    const { container } = render(<IconSetProvider set={full}><Component /></IconSetProvider>);
    expect(container.querySelector('[data-glyph]')?.getAttribute('data-glyph')).toBe(name);
  }
});

it("the set's glyph gets the caller's size, colour and label", () => {
  const { container, rerender } = render(
    <IconSetProvider set={full}><SearchIcon size={24} color="red" accessibilityLabel="Find" /></IconSetProvider>,
  );
  const svg = container.querySelector('[data-glyph]');
  expect(svg?.getAttribute('width')).toBe('24');
  expect(svg?.getAttribute('height')).toBe('24');
  expect(svg?.getAttribute('color')).toBe('red');
  expect(svg?.getAttribute('data-has-color')).toBe('true');
  expect(svg?.getAttribute('role')).toBe('img');
  expect(svg?.getAttribute('aria-label')).toBe('Find');
  rerender(<IconSetProvider set={full}><SearchIcon /></IconSetProvider>);
  expect(container.querySelector('[data-glyph]')?.getAttribute('data-has-color')).toBe('false');
  expect(container.querySelector('[data-glyph]')?.getAttribute('aria-hidden')).toBe('true');
});

it("strokeWidth reaches the set's glyph only when the caller passes one", () => {
  const { container, rerender } = render(<IconSetProvider set={full}><SearchIcon /></IconSetProvider>);
  expect(container.querySelector('[data-glyph]')?.getAttribute('data-has-stroke-width')).toBe('false');
  rerender(<IconSetProvider set={full}><SearchIcon strokeWidth={3} /></IconSetProvider>);
  expect(container.querySelector('[data-glyph]')?.getAttribute('data-has-stroke-width')).toBe('true');
  expect(container.querySelector('[data-glyph]')?.getAttribute('stroke-width')).toBe('3');
  rerender(<SearchIcon />);
  expect(container.querySelector('svg')?.getAttribute('stroke-width')).toBe('2');
});

it('a null set keeps the built-in drawings', () => {
  const { container } = render(<IconSetProvider set={null}><SearchIcon /></IconSetProvider>);
  expect(container.querySelector('[data-glyph]')).toBeNull();
  expect(container.querySelector('svg circle')?.getAttribute('r')).toBe('7');
});

it('a custom createSvgIcon without a glyph name is never redrawn', () => {
  const Mine = createSvgIcon('Mine', () => <path d="M0 0h8" />);
  const { container } = render(<IconSetProvider set={full}><Mine /></IconSetProvider>);
  expect(container.querySelector('[data-glyph]')).toBeNull();
  expect(container.querySelector('svg path')?.getAttribute('d')).toBe('M0 0h8');
});

it('ICON_NAMES has no duplicates and a set may name only some icons', () => {
  expect(new Set(ICON_NAMES).size).toBe(ICON_NAMES.length);
  const partial: IconSet = { search: glyph('search') };
  const { container } = render(<IconSetProvider set={partial}><SearchIcon /><XIcon /></IconSetProvider>);
  expect(container.querySelectorAll('[data-glyph]')).toHaveLength(1);
  expect(container.querySelector('[data-glyph]')?.getAttribute('data-glyph')).toBe('search');
  expect(container.querySelectorAll('svg')).toHaveLength(2);
  expect(container.querySelector('svg:not([data-glyph]) line')).not.toBeNull();
});
