import { afterEach, describe, expect, it } from 'vitest';
import { closingByRegister, holdClose, isRegisterClosing, setEntry, waitForHolds } from './closing';

type Closing = typeof closingByRegister extends Map<string, Map<object, infer V>> ? V : never;
const running = () => new Promise(() => {}) as Closing;

describe('isRegisterClosing (#1275)', () => {
  afterEach(() => { closingByRegister.delete('register-a'); });

  it('C6: is true only for the register whose close is in flight', () => {
    closingByRegister.set('register-a', new Map([[{}, running()]]));
    expect(isRegisterClosing('register-a')).toBe(true);
    expect(isRegisterClosing('register-b')).toBe(false);
  });

  it('D9: without a database any close of the register counts, with one only its own', () => {
    const own = {}, other = {};
    setEntry(closingByRegister, 'register-a', own, running());
    expect(isRegisterClosing('register-a', own)).toBe(true);
    expect(isRegisterClosing('register-a', other)).toBe(false);
    expect(isRegisterClosing('register-a', null)).toBe(true);
    expect(isRegisterClosing('register-a', undefined)).toBe(true);
    expect(isRegisterClosing('register-b', own)).toBe(false);
    expect(isRegisterClosing('register-b')).toBe(false);
  });

  it('D10: no entry is left for the register once every close and hold has ended', async () => {
    const a = {}, b = {};
    const endA = setEntry(closingByRegister, 'register-a', a, running()), endB = setEntry(closingByRegister, 'register-a', b, running());
    endA();
    expect(isRegisterClosing('register-a', a)).toBe(false);
    expect(isRegisterClosing('register-a', b)).toBe(true);
    const later = setEntry(closingByRegister, 'register-a', a, running());
    endA(); // Its own entry is gone; the later one stays.
    expect(isRegisterClosing('register-a', a)).toBe(true);
    later();
    endB();
    expect(closingByRegister.has('register-a')).toBe(false);

    let end!: () => void;
    const long = holdClose('register-a', a, () => new Promise<void>((resolve) => { end = resolve; }));
    await holdClose('register-a', a, async () => {});
    await expect(holdClose('register-a', b, async () => { throw new Error('failed'); })).rejects.toThrow('failed');
    expect(waitForHolds('register-a', a)).toBeInstanceOf(Promise);
    expect(waitForHolds('register-a', b)).toBeUndefined();
    end();
    await long;
    expect(waitForHolds('register-a', a)).toBeUndefined();
  });
});
