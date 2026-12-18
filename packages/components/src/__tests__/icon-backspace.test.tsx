import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { BackspaceIcon, IconSetProvider, hugeiconsIconSet, phosphorIconSet, tablerIconSet } from '../ui';

it('BackspaceIcon comes from the barrel and draws an svg with a path', () => {
  const { container } = render(<BackspaceIcon />);
  expect(container.querySelector('svg path')).toBeTruthy();
});

it.each([
  ['Tabler', tablerIconSet],
  ['Phosphor', phosphorIconSet],
  ['Hugeicons', hugeiconsIconSet],
] as const)('under the %s provider BackspaceIcon draws the set’s backspace glyph', (_, set) => {
  const Glyph = set.backspace;
  const direct = render(<Glyph width={24} height={24} />).container.querySelector('svg');
  const { container } = render(<IconSetProvider set={set}><BackspaceIcon /></IconSetProvider>);
  const viaName = container.querySelector('svg');
  expect(viaName?.innerHTML).toBeTruthy();
  expect(viaName?.innerHTML).toBe(direct?.innerHTML);
});

it('Hugeicons draws the Tabler backspace glyph', () => {
  const hugeicons = render(<hugeiconsIconSet.backspace />).container.querySelector('svg');
  const tabler = render(<tablerIconSet.backspace />).container.querySelector('svg');
  expect(hugeicons?.innerHTML).toBeTruthy();
  expect(hugeicons?.innerHTML).toBe(tabler?.innerHTML);
});
