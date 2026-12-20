import { useScale } from './scale-provider';

/** v2's amount-figure hero step (`text-amt`, line height × 1.1, apps/main/global.css:44,203). */
export const HERO_LINE_HEIGHT = 1.1;

/** The hero figure's font size and line height at the current density step. */
export function useHeroFigureStyle(): { fontSize: number; lineHeight: number } {
  const fontSize = useScale().variables['--text-amt'];
  return { fontSize, lineHeight: Math.round(fontSize * HERO_LINE_HEIGHT) };
}
