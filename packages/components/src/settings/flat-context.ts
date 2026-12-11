import { createContext } from 'react';

/** True inside a `SettingsGroup variant="flat"`: rows there drop their side padding so they line up with the section title (v2). Internal; not exported from the package. */
export const SettingsFlatContext = createContext(false);
