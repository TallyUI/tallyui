import { cleanup, render, screen } from '@testing-library/react';
import { ScrollView, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { MovementSheet } from '../register/movement-sheet';
import { OrderNoteSheet } from '../sale/order-note-sheet';
import { ShortcutHelpSheet, ShortcutProvider } from '../shell/shortcuts';
import { Dialog, DialogBody, DialogContent, DialogTitle } from '../ui/dialog';
import { findFiber, renderedClasses } from './fiber';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

afterEach(cleanup);

it.each(['center', 'left', 'right'] as const)('DHC1 caps only the centred panel (side=%s)', (side) => {
  render(<>
    <Dialog open onOpenChange={vi.fn()}>
      <DialogContent testID="panel" side={side}><DialogTitle>Title</DialogTitle></DialogContent>
    </Dialog>
    <PortalHost />
  </>);
  const classes = renderedClasses(screen.getByTestId('panel'));
  if (side === 'center') expect(classes).toContain('max-h-full');
  else expect(classes).not.toContain('max-h-full');
});

it('DHC2 merges the scroll view and content container classes separately', () => {
  render(<>
    <Dialog open onOpenChange={vi.fn()}>
      <DialogContent>
        <DialogTitle>Title</DialogTitle>
        <DialogBody testID="b" />
        <DialogBody testID="custom" className="gap-3" contentContainerClassName="gap-2" />
        <DialogBody testID="styled" style={{ flexGrow: 1 }} />
      </DialogContent>
    </Dialog>
    <PortalHost />
  </>);
  for (const id of ['b', 'custom', 'styled']) {
    const body = screen.getByTestId(id);
    const scroll = findFiber(body, (fiber) => fiber.type === ScrollView);
    expect(scroll).toBeDefined();
    expect(scroll?.memoizedProps?.horizontal).not.toBe(true);
    const classes = renderedClasses(body);
    expect(classes).toEqual(expect.arrayContaining(['-mx-1', '-my-1']));
    const style = StyleSheet.flatten(scroll?.memoizedProps?.style as StyleProp<ViewStyle>);
    expect(style).toMatchObject({ flexGrow: id === 'styled' ? 1 : 0, flexShrink: 1 });
    const content = String(scroll?.memoizedProps?.contentContainerClassName).split(/\s+/);
    expect(content).toEqual(expect.arrayContaining(['px-1', 'py-1', id === 'custom' ? 'gap-2' : 'gap-4']));
    if (id === 'custom') {
      expect(classes).toContain('gap-3');
      expect(content).not.toContain('gap-4');
    }
  }
});

describe('MovementSheet', () => {
  let db: RegisterDb;
  beforeEach(async () => {
    db = await createRegisterDb();
    await seedSession(db);
  });
  afterEach(async () => { await db.remove(); });

  it('DHC3 scrolls the fields and keeps Confirm in the panel', () => {
    render(<RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>);
    const body = screen.getByTestId('movement-body');
    expect(body.contains(screen.getByTestId('movement-amount'))).toBe(true);
    expect(body.contains(screen.getByTestId('movement-reason'))).toBe(true);
    const confirm = screen.getByTestId('movement-confirm');
    expect(screen.getByTestId('movement-sheet').contains(confirm)).toBe(true);
    expect(body.contains(confirm)).toBe(false);
  });

  it('DHC4 leaves Confirm last in the inline form without a dialog body', () => {
    render(<RegisterHarness db={db}>
      {(register) => <MovementSheet inline register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>);
    expect(screen.queryByTestId('movement-body')).toBeNull();
    expect(screen.getByTestId('movement-sheet').lastElementChild).toBe(screen.getByTestId('movement-confirm'));
  });
});

it('DHC5 scrolls the note without Close only when there are no JSON tabs', () => {
  const props = { value: '', onChangeText: vi.fn(), onOpenChange: vi.fn() };
  const { rerender } = render(<><OrderNoteSheet {...props} /><PortalHost /></>);
  const body = screen.getByTestId('order-note-body');
  expect(body.contains(screen.getByTestId('order-note-input'))).toBe(true);
  expect(body.contains(screen.getByTestId('order-note-close'))).toBe(false);
  rerender(<><OrderNoteSheet {...props} json={{}} /><PortalHost /></>);
  expect(screen.getByTestId('order-note-tabs')).toBeTruthy();
  expect(screen.queryByTestId('order-note-body')).toBeNull();
});

it('DHC6 scrolls the shortcut rows and keeps the title outside', () => {
  render(<ShortcutProvider><ShortcutHelpSheet open testID="help" /><PortalHost /></ShortcutProvider>);
  const body = screen.getByTestId('help-body');
  expect(body.contains(screen.getByTestId('help-sale.checkout'))).toBe(true);
  expect(body.contains(screen.getByRole('heading', { name: 'Keyboard shortcuts' }))).toBe(false);
});
