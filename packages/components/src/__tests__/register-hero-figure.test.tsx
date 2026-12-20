import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type LayoutChangeEvent, Text, TextInput } from 'react-native';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deriveDrawerTerms } from '@tallyui/pos';
import { OpenRegisterCard } from '../register/open-register-card';
import { RegisterCount } from '../register/register-count';
import { RegisterSideHero } from '../register/register-side-sheet';
import { fitHeroFontSize, useHeroFigureStyle } from '../scale/hero-figure';
import { ScaleProvider } from '../scale/scale-provider';
import { findFiber, renderedClasses } from './fiber';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

afterEach(cleanup);

function Probe() {
  const { fontSize, lineHeight } = useHeroFigureStyle();
  return <Text testID="probe">{fontSize}/{lineHeight}</Text>;
}

it("useHeroFigureStyle is the scale's --text-amt with a 1.1 line height", () => {
  const { rerender } = render(<Probe />);
  expect(screen.getByTestId('probe').textContent).toBe('40/44');
  rerender(<ScaleProvider scale="compact"><Probe /></ScaleProvider>);
  expect(screen.getByTestId('probe').textContent).toBe('34/37');
  rerender(<ScaleProvider scale="spacious"><Probe /></ScaleProvider>);
  expect(screen.getByTestId('probe').textContent).toBe('48/53');
});

it.each([
  ['12345678.90', 0, 40, 40],
  ['', 270, 40, 40],
  ['200.00', 270, 40, 40],
  ['12345678.90', 270, 40, 35],
  ['12345678.90', 245, 40, 31],
  ['12345678.90', 20, 40, 12],
  ['12345678.90', 1200, 48, 48],
])('fitHeroFontSize(%s, %i, %i) returns %i', (text, width, max, expected) => {
  expect(fitHeroFontSize(text, width, max)).toBe(expected);
});

it("the side sheet's in-the-drawer figure is bold at 40 px", () => {
  const terms = deriveDrawerTerms({
    session: { id: 'session', countedFloatMinor: 10000 }, movements: [], ledgerRowsBySession: [],
  });
  render(<RegisterSideHero terms={terms} blind={false} currency="EUR" salesCount={0} />);
  const figure = screen.getByTestId('register-panel-hero-figure');
  expect(figure.style.fontSize).toBe('40px');
  expect(figure.style.lineHeight).toBe('44px');
  const classes = renderedClasses(figure);
  expect(classes).toContain('font-bold');
  expect(classes).toContain('tabular-nums');
  expect(classes).not.toContain('font-semibold');
  expect(classes).not.toContain('text-4xl');
});

describe('register amount fields', () => {
  let db: RegisterDb;
  beforeEach(async () => {
    db = await createRegisterDb();
  });
  afterEach(async () => {
    cleanup();
    await db.remove();
  });

  it('the opening amount field is bold at 40 px', () => {
    render(
      <RegisterHarness db={db}>
        {(register) => <OpenRegisterCard register={register} currency="EUR" />}
      </RegisterHarness>,
    );
    const field = screen.getByTestId('open-register-amount');
    expect(field.style.fontSize).toBe('40px');
    const fiber = findFiber(field, (fiber) => fiber.type === TextInput);
    const classes = (fiber?.memoizedProps?.className as string).split(/\s+/);
    expect(classes).toContain('font-bold');
    expect(classes).not.toContain('font-semibold');
    expect(classes).not.toContain('text-4xl');
  });

  it('shrinks a long opening amount to fit and restores the hero size for a short amount', () => {
    render(
      <RegisterHarness db={db}>
        {(register) => <OpenRegisterCard register={register} currency="EUR" />}
      </RegisterHarness>,
    );
    const field = screen.getByTestId('open-register-amount');
    const fiber = findFiber(field, (fiber) => fiber.type === TextInput);
    fireEvent.change(field, { target: { value: '12345678.90' } });
    const onLayout = fiber?.memoizedProps?.onLayout as (event: LayoutChangeEvent) => void;
    act(() => onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 270, height: 62 } } } as LayoutChangeEvent));
    expect(field.style.fontSize).toBe('35px');
    fireEvent.change(field, { target: { value: '200.00' } });
    expect(field.style.fontSize).toBe('40px');
  });

  describe('counting', () => {
    beforeEach(async () => {
      const session = await seedSession(db, 10000);
      const row = await db.register_sessions.findOne(session.id).exec();
      await row?.incrementalPatch({ status: 'counting' });
    });

    it('the count amount field is bold at 40 px', async () => {
      render(
        <RegisterHarness db={db}>
          {(register) => <RegisterCount register={register} currency="EUR" />}
        </RegisterHarness>,
      );
      const field = await screen.findByTestId('count-amount');
      expect(field.style.fontSize).toBe('40px');
      const fiber = findFiber(field, (fiber) => fiber.type === TextInput);
      const classes = (fiber?.memoizedProps?.className as string).split(/\s+/);
      expect(classes).toContain('font-bold');
      expect(classes).toContain('placeholder:font-normal');
      expect(classes).not.toContain('font-semibold');
      expect(classes).not.toContain('text-4xl');
    });

    it('shrinks a long count amount to fit and restores the hero size for a short amount', async () => {
      render(
        <RegisterHarness db={db}>
          {(register) => <RegisterCount register={register} currency="EUR" />}
        </RegisterHarness>,
      );
      const field = await screen.findByTestId('count-amount');
      const fiber = findFiber(field, (fiber) => fiber.type === TextInput);
      fireEvent.change(field, { target: { value: '12345678.90' } });
      const onLayout = fiber?.memoizedProps?.onLayout as (event: LayoutChangeEvent) => void;
      act(() => onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 245, height: 62 } } } as LayoutChangeEvent));
      expect(field.style.fontSize).toBe('31px');
      fireEvent.change(field, { target: { value: '200.00' } });
      expect(field.style.fontSize).toBe('40px');
    });

    it('fits the count amount to the denomination-tile total', async () => {
      render(
        <RegisterHarness db={db}>
          {(register) => <RegisterCount register={register} currency="EUR" />}
        </RegisterHarness>,
      );
      const field = await screen.findByTestId('count-amount') as HTMLInputElement;
      fireEvent.click(screen.getByTestId('count-denominations'));
      fireEvent.click(screen.getByTestId('den-tile-5000'));
      fireEvent.click(screen.getByTestId('den-tile-5000'));
      expect(field.value).toBe('100.00');
      const fiber = findFiber(field, (fiber) => fiber.type === TextInput);
      const onLayout = fiber?.memoizedProps?.onLayout as (event: LayoutChangeEvent) => void;
      act(() => onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 150, height: 62 } } } as LayoutChangeEvent));
      expect(field.style.fontSize).toBe('36px');
    });

    it('the count amount follows a Compact scale', async () => {
      render(
        <ScaleProvider scale="compact">
          <RegisterHarness db={db}>
            {(register) => <RegisterCount register={register} currency="EUR" />}
          </RegisterHarness>
        </ScaleProvider>,
      );
      expect((await screen.findByTestId('count-amount')).style.fontSize).toBe('34px');
    });
  });
});
