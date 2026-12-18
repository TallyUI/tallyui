// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import type { TextInput, TextInputProps } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { FontProvider } from '../fonts';
import { SearchInput } from '../input/search-input';
import { Combobox, ComboboxContent, ComboboxInput } from '../ui/combobox';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';

const calls: TextInputProps[] = [];
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  TextInput: React.forwardRef<Pick<TextInput, 'focus'>, TextInputProps>(function MockTextInput(props, ref) {
    calls.push(props);
    React.useImperativeHandle(ref, () => ({ focus() {} }));
    return null;
  }),
}));

const body = '"DM Sans", system-ui, sans-serif';
const num = '"JetBrains Mono", ui-monospace, monospace';

function renderInstrument(children: React.ReactNode) {
  return render(<FontProvider font="instrument" loadFonts={async () => {}}>{children}</FontProvider>);
}

afterEach(() => {
  cleanup();
  calls.length = 0;
});

describe('input font selection', () => {
  it('leaves the field style unset without a provider', () => {
    render(<Input><Input.Field value="" /></Input>);
    expect(calls.at(-1)).toBeDefined();
    expect(calls.at(-1)?.style).toBeUndefined();
  });

  it('uses the loaded body face for fields', async () => {
    renderInstrument(<Input><Input.Field value="" /></Input>);
    await waitFor(() => expect(calls.at(-1)?.style).toEqual([{ fontFamily: body }, undefined]));
  });

  it('uses the numbers face for tabular-nums', async () => {
    renderInstrument(<Input><Input.Field className="tabular-nums" /></Input>);
    await waitFor(() => expect(calls.at(-1)?.style).toEqual([{ fontFamily: num }, undefined]));
  });

  it('defers to an explicit font-mono class after loading', async () => {
    renderInstrument(<Input><Input.Field /><Input.Field className="font-mono" /></Input>);
    await waitFor(() => expect(calls.at(-2)?.style).toEqual([{ fontFamily: body }, undefined]));
    expect(calls.at(-1)?.style).toBeUndefined();
  });

  it('keeps the caller style last', async () => {
    renderInstrument(<Input><Input.Field style={{ color: 'red' }} /></Input>);
    await waitFor(() => expect(calls.at(-1)?.style).toEqual([{ fontFamily: body }, { color: 'red' }]));
  });

  it('uses the body face for textareas', async () => {
    renderInstrument(<Textarea />);
    await waitFor(() => expect(calls.at(-1)?.style).toEqual([{ fontFamily: body }, undefined]));
  });

  it('prepends the body face to search input styles', async () => {
    renderInstrument(<SearchInput value="" onChangeText={() => {}} />);
    await waitFor(() => {
      const style = calls.at(-1)?.style;
      expect(Array.isArray(style) && style[0]).toEqual({ fontFamily: body });
    });
  });

  it('forwards the field ref to the native input', () => {
    const ref = React.createRef<TextInput>();
    render(<Input><Input.Field ref={ref} /></Input>);
    expect(ref.current?.focus).toBeTypeOf('function');
  });

  it('uses the body face for the combobox search', async () => {
    renderInstrument(<>
      <Combobox open><ComboboxContent><ComboboxInput testID="search" /></ComboboxContent></Combobox>
      <PortalHost />
    </>);
    await waitFor(() => expect(calls.at(-1)?.style).toEqual([{ fontFamily: body }, undefined]));
  });
});

describe('placeholder tone', () => {
  it('uses the muted tone for Input.Field', () => {
    render(<Input><Input.Field /></Input>);
    expect(calls.at(-1)?.placeholderTextColorClassName).toBe('accent-muted-foreground');
    expect(calls.at(-1)?.className).not.toContain('placeholder:');
  });

  it('uses the muted tone for Textarea', () => {
    render(<Textarea />);
    expect(calls.at(-1)?.placeholderTextColorClassName).toBe('accent-muted-foreground');
    expect(calls.at(-1)?.className).not.toContain('placeholder:');
  });

  it('uses the muted tone for ComboboxInput', async () => {
    render(<>
      <Combobox open><ComboboxContent><ComboboxInput testID="search" /></ComboboxContent></Combobox>
      <PortalHost />
    </>);
    await waitFor(() => expect(calls.at(-1)?.placeholderTextColorClassName).toBe('accent-muted-foreground'));
    expect(calls.at(-1)?.className).not.toContain('placeholder:');
  });

  it('honours the caller’s tone for Input.Field and Textarea', () => {
    render(<Input><Input.Field placeholderTextColorClassName="accent-red-500" /></Input>);
    expect(calls.at(-1)?.placeholderTextColorClassName).toBe('accent-red-500');
    render(<Textarea placeholderTextColorClassName="accent-red-500" />);
    expect(calls.at(-1)?.placeholderTextColorClassName).toBe('accent-red-500');
  });

  it('honours the caller’s tone for ComboboxInput', async () => {
    const tone = { placeholderTextColorClassName: 'accent-red-500' };
    render(<>
      <Combobox open><ComboboxContent><ComboboxInput testID="search" {...tone} /></ComboboxContent></Combobox>
      <PortalHost />
    </>);
    await waitFor(() => expect(calls.at(-1)?.placeholderTextColorClassName).toBe('accent-red-500'));
  });
});
