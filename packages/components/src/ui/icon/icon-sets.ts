import type { IconSet } from './icon-set';
import { hugeiconsIconSet } from './sets/hugeicons';
import { phosphorIconSet } from './sets/phosphor';
import { tablerIconSet } from './sets/tabler';

/** The complete built-in icon sets, keyed by their stored ids. */
export const ICON_SETS = { tabler: tablerIconSet, hugeicons: hugeiconsIconSet, phosphor: phosphorIconSet } as const satisfies Record<string, Required<IconSet>>;
/** An id for a built-in icon set. */
export type IconSetId = keyof typeof ICON_SETS;
/** The built-in icon set ids in display order. */
export const ICON_SET_IDS = Object.keys(ICON_SETS) as IconSetId[];
/** The device setting that follows the theme. */
export const ICON_SETTING_AUTO = 'auto';
/** The choices offered by DisplaySettings, starting with Match theme. */
export const ICON_SETTINGS: readonly ('auto' | IconSetId)[] = [ICON_SETTING_AUTO, ...ICON_SET_IDS];

/** Resolves a stored choice; v2's theme rule maps light and dark, TallyUI's only themes, to tabler. */
export function resolveIconSet(value: unknown, auto: IconSetId = 'tabler'): IconSetId {
  return ICON_SET_IDS.find((id) => id === value) ?? auto;
}
