import { TextClassContext } from '@tallyui/primitives';
import { render } from '@testing-library/react';
import type { SvgProps } from 'react-native-svg';
import { expect, it, vi } from 'vitest';
import { IconSetProvider } from '../ui';
import { Icon } from '../ui/icon';
import { CopyIcon } from '../ui/icon/copy-icon';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, Platform: { ...rn.Platform, OS: 'ios' } };
});

vi.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => {
    const style: { color?: string } = {};
    for (const token of className.split(' ')) {
      if (token === 'text-muted-foreground') style.color = '#94a3b8';
      if (token === 'text-primary') style.color = '#2563eb';
    }
    return style;
  },
  useCSSVariable: (name: string) => (name === '--color-foreground' ? '#f1f5f9' : undefined),
}));

it('n1: uses the theme foreground without a provider', () => {
  const { container } = render(<CopyIcon />);
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#f1f5f9');
});

it('n2: uses the colour from the text class', () => {
  const { container } = render(
    <TextClassContext.Provider value="text-sm text-muted-foreground"><CopyIcon /></TextClassContext.Provider>,
  );
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#94a3b8');
});

it('n3: prefers an explicit colour to the text colour', () => {
  const { container } = render(
    <TextClassContext.Provider value="text-sm text-muted-foreground"><CopyIcon color="#123456" /></TextClassContext.Provider>,
  );
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#123456');
});

it('n4: uses the theme foreground when the text class has no colour', () => {
  const { container } = render(<TextClassContext.Provider value="text-sm"><CopyIcon /></TextClassContext.Provider>);
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#f1f5f9');
});

it('n5: passes the theme foreground to a replacement glyph', () => {
  const Fake = (props: SvgProps) => <svg data-glyph="copy" {...(props as object)} />;
  const { container } = render(<IconSetProvider set={{ copy: Fake }}><CopyIcon /></IconSetProvider>);
  expect(container.querySelector('[data-glyph="copy"]')?.getAttribute('color')).toBe('#f1f5f9');
});

it('n6: uses the icon text class without a provider', () => {
  const { container } = render(<CopyIcon className="text-primary" />);
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#2563eb');
});

it('n7: prefers the icon text class to the context class', () => {
  const { container } = render(
    <TextClassContext.Provider value="text-sm text-muted-foreground"><CopyIcon className="text-primary" /></TextClassContext.Provider>,
  );
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#2563eb');
});

it('n8: prefers an explicit colour to both text classes', () => {
  const { container } = render(
    <TextClassContext.Provider value="text-sm text-muted-foreground"><CopyIcon className="text-primary" color="#123456" /></TextClassContext.Provider>,
  );
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#123456');
});

it('n9: uses the Icon wrapper colour without a provider', () => {
  const { container } = render(<Icon className="text-primary"><CopyIcon /></Icon>);
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#2563eb');
});

it('n10: prefers the Icon wrapper colour to the outer text class', () => {
  const { container } = render(
    <TextClassContext.Provider value="text-sm text-muted-foreground">
      <Icon className="text-primary"><CopyIcon /></Icon>
    </TextClassContext.Provider>,
  );
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#2563eb');
});
