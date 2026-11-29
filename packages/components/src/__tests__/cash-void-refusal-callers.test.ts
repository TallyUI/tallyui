// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const skippedDirectories = ['node_modules', 'dist', '__tests__'];

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return skippedDirectories.includes(entry.name) ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
  });
}

it('every production cashVoidRefusal call passes the parts', () => {
  const root = fileURLToPath(new URL('../../../../', import.meta.url));
  const files = ['packages', 'apps'].flatMap((group) =>
    readdirSync(join(root, group), { withFileTypes: true }).flatMap((entry) => {
      if (!entry.isDirectory() || skippedDirectories.includes(entry.name)) return [];
      const src = join(root, group, entry.name, 'src');
      return existsSync(src) ? sourceFiles(src) : [];
    }));
  let calls = 0;
  for (const path of files) {
    const file = relative(root, path);
    const source = readFileSync(path, 'utf8');
    if (!source.includes('cashVoidRefusal')) continue;
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && /(?:^|\.)cashVoidRefusal$/.test(node.expression.getText(tree))) {
        calls++;
        const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source.slice(node.arguments.pos, node.arguments.end));
        let depth = 0, count = 0, hasArgument = false;
        while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) {
          const token = scanner.getTokenText();
          if (!depth && token === ',') { count++; hasArgument = false; continue; }
          hasArgument = true;
          if (['(', '[', '{'].includes(token)) depth++;
          if ([')', ']', '}'].includes(token)) depth--;
        }
        const { line } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
        expect(count + Number(hasArgument), `${file}:${line + 1}`).toBe(3);
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  expect(calls).toBeGreaterThanOrEqual(2); // voidTender's live check and the cancel view's sequence pre-check; the ledger reads sale.voidRefusal (#1495)
});
