import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: [path.resolve(__dirname, 'packages/storage-sqlite/vitest.premium-flag.ts')],
    include: [
      'packages/**/*.test.{ts,tsx}',
      'connectors/**/*.test.{ts,tsx}',
      'apps/mock-api/**/*.test.ts',
      'apps/demo/**/*.test.ts',
      'apps/web/content/docs/**/*.test.ts',
      'apps/web/src/lib/**/*.test.{ts,tsx}',
      'apps/web/src/components/**/*.test.tsx',
      'scripts/**/*.test.ts',
    ],
    typecheck: {
      include: ['packages/**/*.test-d.ts', 'connectors/**/*.test-d.ts'],
    },
  },
  resolve: {
    alias: {
      // Monorepo package aliases — resolve to source for fast feedback
      '@tallyui/core': path.resolve(__dirname, 'packages/core/src'),
      '@tallyui/database': path.resolve(__dirname, 'packages/database/src'),
      '@tallyui/components': path.resolve(__dirname, 'packages/components/src'),
      '@tallyui/connector-woocommerce': path.resolve(__dirname, 'connectors/woocommerce/src'),
      '@tallyui/connector-medusa': path.resolve(__dirname, 'connectors/medusa/src'),
      '@tallyui/connector-shopify': path.resolve(__dirname, 'connectors/shopify/src'),
      '@tallyui/connector-vendure': path.resolve(__dirname, 'connectors/vendure/src'),
      '@tallyui/theme': path.resolve(__dirname, 'packages/theme/src'),
      '@tallyui/storage-sqlite': path.resolve(__dirname, 'packages/storage-sqlite/src'),
      '@tallyui/pos': path.resolve(__dirname, 'packages/pos/src'),
      '@tallyui/primitives': path.resolve(__dirname, 'packages/primitives/src'),
      '@tallyui/extensions': path.resolve(__dirname, 'packages/extensions/src'),
      '@tallyui/mock-api': path.resolve(__dirname, 'apps/mock-api/src'),
      // React Native → Web for component rendering in tests
      'react-native': 'react-native-web',
      'react-native-svg': path.resolve(__dirname, 'packages/components/node_modules/react-native-svg/src/elements.web.ts'),
      // uniwind needs CSSRuleList at import, which jsdom lacks; web icons never call it and the native icon test mocks it (#1686).
      'uniwind': path.resolve(__dirname, 'packages/components/src/__tests__/uniwind-stub.ts'),
      // Deduplicate React to a single copy (prevents "multiple copies" errors)
      'react': path.resolve(__dirname, 'node_modules/react'),
      'react-dom': path.resolve(__dirname, 'node_modules/react-dom'),
    },
  },
});
