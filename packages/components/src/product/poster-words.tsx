// Ported from v2 poster-tile/index.tsx WORDS and scrim.tsx / scrim-stops.ts (MIT, WCPOS).
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import { cn } from '@tallyui/theme';

// v2's 48 px band below each catalogue and category square makes a tile about 170×218 at four columns.
export const POSTER_BAND = 48;
// Height of the fade above the words.
const SCRIM_REACH = 48;
// Card opacity at the foot of the fade and behind the words.
const SCRIM_STRENGTH = 0.92;
// Radius of the web backdrop blur.
const SCRIM_BLUR_PX = 6;
// Each pair gives a fraction of the reach and the fraction of full strength there.
const SCRIM_STOPS = [
  [0, 0], [0.018, 0.002], [0.048, 0.008], [0.09, 0.021], [0.139, 0.042], [0.198, 0.075],
  [0.27, 0.126], [0.35, 0.194], [0.435, 0.278], [0.53, 0.382], [0.66, 0.541], [0.81, 0.738], [1, 1],
] as const;
const MASK = `linear-gradient(to bottom, ${SCRIM_STOPS.map(([at, of]) => `rgb(0 0 0 / ${of}) ${at * SCRIM_REACH}px`).join(', ')}, #000 100%)`;
const BLUR = {
  backdropFilter: `blur(${SCRIM_BLUR_PX}px)`, WebkitBackdropFilter: `blur(${SCRIM_BLUR_PX}px)`,
  maskImage: MASK, WebkitMaskImage: MASK,
} as object;
const FADE = {
  height: SCRIM_REACH,
  backgroundImage: `linear-gradient(to bottom, ${SCRIM_STOPS.map(([at, of]) =>
    `color-mix(in srgb, var(--color-card) ${(of * SCRIM_STRENGTH * 100).toFixed(2)}%, transparent) ${at * SCRIM_REACH}px`).join(', ')})`,
} as object;
const PLATEAU = { top: SCRIM_REACH, opacity: SCRIM_STRENGTH };

export function PosterWords({ scrim, testID, children }: { scrim: boolean; testID: string; children: ReactNode }): JSX.Element {
  return (
    <View testID={testID} className={cn('absolute inset-x-0 bottom-0 max-h-full gap-0.5 overflow-hidden', scrim ? 'px-2.5 pb-2.5' : 'p-2.5')}
      style={scrim ? { paddingTop: SCRIM_REACH } : undefined}>
      {scrim ? <>
        <View testID={`${testID}-blur`} pointerEvents="none" aria-hidden className="absolute inset-0" style={BLUR} />
        <View testID={`${testID}-fade`} pointerEvents="none" aria-hidden className="absolute inset-x-0 top-0" style={FADE} />
        <View testID={`${testID}-plateau`} pointerEvents="none" aria-hidden className="absolute inset-x-0 bottom-0 bg-card" style={PLATEAU} />
      </> : null}
      {children}
    </View>
  );
}
