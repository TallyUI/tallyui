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
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : [];
  });
}

function classTokens(element: ts.JsxOpeningLikeElement): string[] {
  for (const prop of element.attributes.properties) {
    if (!ts.isJsxAttribute(prop) || prop.name.getText() !== 'className' || !prop.initializer) continue;
    const value = ts.isJsxExpression(prop.initializer) ? prop.initializer.expression : prop.initializer;
    if (value && ts.isStringLiteral(value)) return value.text.split(/\s+/);
  }
  return [];
}

function iconChildren(node: ts.Node): ts.JsxOpeningLikeElement[] {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const element = ts.isJsxElement(node) ? node.openingElement : node;
    return /^[A-Z]\w*Icon$/.test(element.tagName.getText()) ? [element] : [];
  }
  if (ts.isJsxExpression(node) && node.expression) return iconChildren(node.expression);
  if (ts.isParenthesizedExpression(node)) return iconChildren(node.expression);
  if (ts.isConditionalExpression(node)) return [...iconChildren(node.whenTrue), ...iconChildren(node.whenFalse)];
  if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
    return iconChildren(node.right);
  }
  return [];
}

it('every SVG icon in a text-coloured View wrapper carries the colour class itself (#1686)', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const violations: string[] = [];
  let wrappers = 0;
  for (const path of sourceFiles(root)) {
    const file = relative(root, path);
    const tree = ts.createSourceFile(file, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    function visit(node: ts.Node) {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'View') {
        const colours = classTokens(node.openingElement).filter((token) => token.startsWith('text-') && !/^text-(?:xs|sm|base|lg|xl|[2-9]xl|left|center|right|justify|start|end|\[.*\])$/.test(token));
        if (colours.length) {
          const icons = node.children.flatMap(iconChildren);
          if (icons.length) wrappers++;
          for (const icon of icons) {
            const tokens = classTokens(icon);
            if (colours.every((colour) => tokens.includes(colour))) continue;
            const { line } = tree.getLineAndCharacterOfPosition(icon.getStart(tree));
            violations.push(`${file}:${line + 1} ${icon.tagName.getText()} needs ${colours.join(' ')}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  expect(violations).toEqual([]);
  expect(wrappers).toBeGreaterThan(20);
});
