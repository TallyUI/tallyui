/** Throwaway, for the native build of probe-late-typing.yml. */
const path = require('path');

const off = { platforms: { android: null, ios: null } };

module.exports = {
  dependencies: {
    // The form's icons need it, and it is a dependency of @tallyui/components, not of this app: linked from there, so the lockfile stays.
    'react-native-svg': { root: path.resolve(__dirname, '../../packages/components/node_modules/react-native-svg') },
    // Older than React Native 0.81 expects, and the probe's bundle holds neither.
    'react-native-screens': off,
    'react-native-safe-area-context': off,
  },
};
