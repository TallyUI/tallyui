import { expect, it } from 'vitest';
import { growFrame, LANDING } from '../sale/grow-frame';

const h = 44;
const panel = 300;
const offset = -(h + (LANDING - h) / 2); // the bordered stepper row centred on the trigger

it('the landing is the panel\'s 1 px border plus the stepper row: 48 px cells and a 1 px hairline', () => {
  expect(LANDING).toBe(50);
});

it('grows down when the panel fits below the trigger', () => {
  expect(growFrame({ top: 100, height: h }, panel, 800)).toEqual({ grow: 'down', offset });
});

it('grows up, with the same offset, when it fits only above', () => {
  expect(growFrame({ top: 600, height: h }, panel, 800)).toEqual({ grow: 'up', offset });
});

it('fitting neither way with more room below, it grows down and slides up until its bottom meets the window', () => {
  const box = { top: 100, height: h };
  const frame = growFrame(box, panel, 350);
  expect(frame).toEqual({ grow: 'down', offset: offset + (350 - panel) - (box.top - (LANDING - h) / 2) });
  expect(box.top + h + frame.offset + panel).toBe(350);
});

it('fitting neither way with more room above, it grows up from the window top', () => {
  const box = { top: 200, height: h };
  const frame = growFrame(box, panel, 280);
  expect(frame).toEqual({ grow: 'up', offset: box.top - Math.min(280, panel) });
  expect(box.top - frame.offset - panel).toBe(-20);
  expect(growFrame(box, panel, 350)).toEqual({ grow: 'up', offset: box.top - panel });
});

it('with no trigger box it grows down from a zero-height trigger', () => {
  expect(growFrame(undefined, panel, 800)).toEqual({ grow: 'down', offset: -LANDING / 2 });
});
