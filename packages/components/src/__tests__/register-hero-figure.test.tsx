import { cleanup, render, screen } from '@testing-library/react';
import { Text, TextInput } from 'react-native';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deriveDrawerTerms } from '@tallyui/pos';
import { OpenRegisterCard } from '../register/open-register-card';
import { RegisterCount } from '../register/register-count';
import { RegisterSideHero } from '../register/register-side-sheet';
import { useHeroFigureStyle } from '../scale/hero-figure';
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
