import { cleanup, render, screen } from '@testing-library/react';
import { AccessibilityInfo, ScrollView, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeSession, writeClosure } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ClosureSheet } from '../register/closure-sheet';
import { MovementSheet } from '../register/movement-sheet';
import { SwitchConfirm } from '../register/switch-confirm';
import { OrderNoteSheet } from '../sale/order-note-sheet';
import { RestartReleaseDialog } from '../sale/restart-release-dialog';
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

  it.each([false, true])('DHC11 keeps validation directly before Confirm (inline=%s)', (inline) => {
    render(<RegisterHarness db={db}>
      {(register) => <MovementSheet inline={inline} register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>);
    const invalid = screen.getByTestId('movement-invalid');
    expect(screen.getByTestId('movement-sheet').contains(invalid)).toBe(true);
    if (!inline) expect(screen.getByTestId('movement-body').contains(invalid)).toBe(false);
    expect(screen.getByTestId('movement-confirm').previousElementSibling).toBe(invalid);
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

it('DHC7 scrolls the closure number and keeps the title and Done outside', async ({ onTestFinished }) => {
  const db = await createRegisterDb();
  const motion = vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  onTestFinished(async () => {
    motion.mockRestore();
    await db.remove();
  });
  const session = await seedSession(db);
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
  await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
  });
  render(<RegisterHarness db={db}>
    {(register) => <ClosureSheet register={register} currency="EUR" onDone={vi.fn()} />}
  </RegisterHarness>);
  const sheet = await screen.findByTestId('closure-sheet');
  const body = screen.getByTestId('closure-body');
  expect(body.contains(screen.getByTestId('closure-number'))).toBe(true);
  for (const id of ['closure-title', 'closure-done']) {
    const control = screen.getByTestId(id);
    expect(sheet.contains(control)).toBe(true);
    expect(body.contains(control)).toBe(false);
  }
});

it('DHC8 scrolls the switch description above the footer and omits an empty body', () => {
  const props = { onConfirm: vi.fn(), onCancel: vi.fn(), layout: 'footer' as const };
  const warnings = { warnings: [], unsentSales: 0, sessionOpen: false };
  const { rerender } = render(<>
    <SwitchConfirm {...props} kind="register" targetName="Till 2" warnings={{ ...warnings, kind: 'register' }} />
    <PortalHost />
  </>);
  const body = screen.getByTestId('switch-confirm-body');
  expect(body.contains(screen.getByTestId('switch-confirm-description'))).toBe(true);
  expect(body.contains(screen.getByTestId('switch-confirm-confirm'))).toBe(false);
  rerender(<><SwitchConfirm {...props} kind="signOut" warnings={{ ...warnings, kind: 'signOut' }} /><PortalHost /></>);
  expect(screen.queryByTestId('switch-confirm-body')).toBeNull();
});

it('DHC9 scrolls the stacked switch buttons and keeps the title outside', () => {
  const warnings = { kind: 'signOut' as const, warnings: [], unsentSales: 0, sessionOpen: false };
  render(<><SwitchConfirm kind="signOut" warnings={warnings} onConfirm={vi.fn()} onCancel={vi.fn()} /><PortalHost /></>);
  const body = screen.getByTestId('switch-confirm-body');
  expect(body.contains(screen.getByTestId('switch-confirm-confirm'))).toBe(true);
  expect(body.contains(screen.getByTestId('switch-confirm-cancel'))).toBe(true);
  expect(body.contains(screen.getByTestId('switch-confirm-title'))).toBe(false);
});

it('DHC10 scrolls the release checkbox and keeps the footer buttons outside', () => {
  render(<><RestartReleaseDialog amount="€10.00" onCancel={vi.fn()} onRelease={vi.fn()} /><PortalHost /></>);
  const body = screen.getByTestId('restart-release-dialog-body');
  expect(body.contains(screen.getByTestId('restart-release-dialog-tick'))).toBe(true);
  expect(body.contains(screen.getByTestId('restart-release-dialog-cancel'))).toBe(false);
  expect(body.contains(screen.getByTestId('restart-release-dialog-confirm'))).toBe(false);
});
