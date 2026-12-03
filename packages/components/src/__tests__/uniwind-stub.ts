// Test-only stand-in for uniwind under jsdom, loaded through the
// vitest.config.ts alias (#1686).
export function useResolveClassNames(_className: string): Record<string, unknown> {
  return {};
}

export function useCSSVariable(_name: string | string[]): undefined {
  return undefined;
}
