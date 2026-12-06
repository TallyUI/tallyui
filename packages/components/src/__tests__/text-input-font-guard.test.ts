// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return ['__tests__', 'node_modules', 'dist'].includes(entry.name) ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
  });
}

function importsTextInput(file: string, source: string): boolean {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  return tree.statements.some((node) => {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier) || node.moduleSpecifier.text !== 'react-native') return false;
    const clause = node.importClause;
    const bindings = clause?.namedBindings;
    return !clause?.isTypeOnly && !!bindings && ts.isNamedImports(bindings) && bindings.elements.some(
      (element) => !element.isTypeOnly && (element.propertyName ?? element.name).text === 'TextInput',
    );
  });
}

it('only FontTextInput imports the native TextInput as a value', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const files = sourceFiles(root).filter((path) => importsTextInput(path, readFileSync(path, 'utf8')));
  expect(files.map((path) => relative(root, path))).toEqual(['ui/input/font-text-input.tsx']);
});

it('flags value imports but not type-only imports', () => {
  expect(importsTextInput('fixture.ts', "import { TextInput } from 'react-native'")).toBe(true);
  expect(importsTextInput('fixture.ts', "import { type TextInput } from 'react-native'")).toBe(false);
});
