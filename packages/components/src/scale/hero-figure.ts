import { useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { useScale } from './scale-provider';

/** v2's amount-figure hero step (`text-amt`, line height × 1.1, apps/main/global.css:44,203). */
export const HERO_LINE_HEIGHT = 1.1;

/** The hero figure's font size and line height at the current density step. */
export function useHeroFigureStyle(): { fontSize: number; lineHeight: number } {
  const fontSize = useScale().variables['--text-amt'];
  return { fontSize, lineHeight: Math.round(fontSize * HERO_LINE_HEIGHT) };
}

const DIGIT_EM = 0.71; // The widest bold digit we ship: DM Sans 700's zero, 0.704 em.
const OTHER_EM = 0.34; // Separators take about half a digit.
const FIELD_INSET = 8; // Reserve pixels for padding and the caret.
const MIN_FONT_SIZE = 12; // Keep the amount legible in narrow fields.

/** The largest whole font size, up to `max`, at which `text` fits `width`; `max` before the width is known. */
export function fitHeroFontSize(text: string, width: number, max: number): number {
  if (width <= 0 || !text) return max;
  let em = 0;
  for (const char of text) em += /\d/.test(char) ? DIGIT_EM : OTHER_EM;
  return Math.max(MIN_FONT_SIZE, Math.min(max, Math.floor((width - FIELD_INSET) / em)));
}

/** An amount field's font size: the hero size, stepped down so a long amount is never cut. */
export function useHeroFieldFit(text: string): {
  fontSize: number;
  onLayout: (event: LayoutChangeEvent) => void;
} {
  const [width, setWidth] = useState(0);
  const max = useHeroFigureStyle().fontSize;
  return {
    fontSize: fitHeroFontSize(text, width, max),
    onLayout: (event) => setWidth(event.nativeEvent.layout.width),
  };
}
