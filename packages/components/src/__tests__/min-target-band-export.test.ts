// The components typecheck (tsc) enforces the type half of X2, not Vitest at runtime.
import { describe, expect, expectTypeOf, it } from 'vitest';
import * as components from '../index';
import { MinTargetBand, type MinTargetBandProps } from '../index';
import * as scale from '../scale';
import { MinTargetBand as fromModule } from '../scale/min-target';

describe('MinTargetBand exports', () => {
  it('X1: exports MinTargetBand from the package root', () => {
    expect(MinTargetBand).toBe(fromModule);
  });

  it("X2: MinTargetBandProps is the component's props type", () => {
    expectTypeOf<Parameters<typeof MinTargetBand>[0]>().toEqualTypeOf<MinTargetBandProps>();
    const props: MinTargetBandProps = { square: true };
    expect(props.square).toBe(true);
  });

  it('X3: does not export useMinTarget from the package root', () => {
    expect('useMinTarget' in components).toBe(false);
  });

  it('X4: does not export useMinTarget from the scale barrel', () => {
    expect('useMinTarget' in scale).toBe(false);
  });
});
