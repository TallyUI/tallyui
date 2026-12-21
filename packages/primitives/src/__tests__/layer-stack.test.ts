import { describe, it, expect } from 'vitest';
import { isTopLayer, isTopPressLayer, pushLayer, removeLayer } from '../layer-stack';

// The stack is module-level and shared, so every test removes what it pushed.
describe('layer-stack (#2081)', () => {
  it('L1: a child pushed before its parent stays on top', () => {
    pushLayer('l1-child', 'l1-parent');
    pushLayer('l1-parent');
    expect(isTopLayer('l1-child')).toBe(true);
    expect(isTopLayer('l1-parent')).toBe(false);
    removeLayer('l1-child');
    expect(isTopLayer('l1-parent')).toBe(true);
    removeLayer('l1-parent');
  });

  it('L2: grandchild, child, parent pushed in that order leave the grandchild on top; removing it tops the child', () => {
    pushLayer('l2-grandchild', 'l2-child');
    pushLayer('l2-child', 'l2-parent');
    pushLayer('l2-parent');
    expect(isTopLayer('l2-grandchild')).toBe(true);
    removeLayer('l2-grandchild');
    expect(isTopLayer('l2-child')).toBe(true);
    removeLayer('l2-child');
    expect(isTopLayer('l2-parent')).toBe(true);
    removeLayer('l2-parent');
  });

  it('L3: a layer with no parent pushed after a parent-and-child pair goes on top', () => {
    pushLayer('l3-child', 'l3-parent');
    pushLayer('l3-parent');
    pushLayer('l3-other');
    expect(isTopLayer('l3-other')).toBe(true);
    removeLayer('l3-other');
    expect(isTopLayer('l3-child')).toBe(true);
    removeLayer('l3-child');
    removeLayer('l3-parent');
  });

  it('L4: removeLayer forgets the parent, so a later push of the same id without one is not a child', () => {
    pushLayer('l4-a', 'l4-b');
    removeLayer('l4-a');
    // Pushed again with no parent: a stale l4-a -> l4-b entry would put l4-b under it.
    pushLayer('l4-a');
    pushLayer('l4-b');
    expect(isTopLayer('l4-b')).toBe(true);
    removeLayer('l4-b');
    removeLayer('l4-a');
  });

  it('L-T1: a transient layer is top for Escape but skipped for presses', () => {
    pushLayer('a');
    pushLayer('t', undefined, true);
    expect(isTopLayer('t')).toBe(true);
    expect(isTopPressLayer('a')).toBe(true);
    expect(isTopPressLayer('t')).toBe(false);
    removeLayer('t');
    removeLayer('a');
  });

  it('L-T2: removing a transient layer clears its flag', () => {
    pushLayer('t', undefined, true);
    removeLayer('t');
    pushLayer('t');
    expect(isTopPressLayer('t')).toBe(true);
    removeLayer('t');
  });
});
