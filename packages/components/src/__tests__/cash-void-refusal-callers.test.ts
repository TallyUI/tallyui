// @vitest-environment node
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('every production cashVoidRefusal call passes the parts', () => {
  const root = fileURLToPath(new URL('../../../../', import.meta.url));
  const files = globSync('{packages,apps}/*/src/**/*.{ts,tsx}', { cwd: root,
    exclude: ['**/node_modules/**', '**/dist/**', '**/__tests__/**', '**/*.test.*'] });
  let calls = 0;
  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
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
  expect(calls).toBeGreaterThanOrEqual(3);
});
