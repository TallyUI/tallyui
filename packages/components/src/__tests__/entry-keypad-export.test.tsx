import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { EntryKeypad, type EntryKeypadProps, KEYPAD_CELLS } from '../index';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(() => { cleanup(); vi.useRealTimers(); });

const id = (name: string) => screen.getByTestId(name);
const digit = (key: string) => fireEvent.click(id(`entry-keypad-key-${key}`));

function openCell(kind: EntryKeypadProps['kind'] = 'price', accept = true) {
  vi.useFakeTimers();
  const onOpen = vi.fn<(replace: (text: string) => void) => void>();
  const onClose = vi.fn();
  const rest = kind === 'price' ? '5.00' : '5';
  function Host() {
    const [text, setText] = useState(rest);
    return <>
      <EntryKeypad kind={kind} testID="entry" label={kind} text={text} rest={rest}
        places={kind === 'price' ? 2 : 0} busy={kind === 'count'}
        onOpen={() => onOpen(setText)}
        onText={(next) => {
          if (accept) setText(next);
          return accept;
        }}
        onClose={(discard) => onClose(discard, text)} />
      <PortalHost />
    </>;
  }
  render(<Host />);
  act(() => id('entry').focus());
  fireEvent.click(id('entry'));
  act(() => { vi.advanceTimersByTime(300); });
  return { onOpen, onClose };
}

it('opens once on web and starts a new number after the host replaces the price', () => {
  expect(KEYPAD_CELLS).toBe(true);
  const { onOpen } = openCell();
  expect(onOpen).toHaveBeenCalledTimes(1);
  digit('2');
  expect(id('entry-value').textContent).toBe('2');
  const [replace] = onOpen.mock.calls[0];
  act(() => replace('12.50'));
  expect(id('entry-value').textContent).toBe('12.50');
  digit('7');
  expect(id('entry-value').textContent).toBe('7');
});

it.each([['Enter', false], ['Escape', true]] as const)('%s closes the price with discard=%s', (key, discard) => {
  const { onClose } = openCell();
  digit('4');
  digit('2');
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
  expect(onClose.mock.calls).toEqual([[discard, '42']]);
});

it('discards the edit when the host refuses the new text', () => {
  const { onClose } = openCell('price', false);
  digit('6');
  expect(onClose.mock.calls).toEqual([[true, '5.00']]);
});

it('disables both count steps while busy but still takes a digit', () => {
  openCell('count');
  expect(id('entry-step-down').getAttribute('aria-disabled')).toBe('true');
  expect(id('entry-step-up').getAttribute('aria-disabled')).toBe('true');
  digit('8');
  expect(id('entry-value').textContent).toBe('8');
});
