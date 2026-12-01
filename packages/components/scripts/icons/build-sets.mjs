// Generates the ready-made icon sets in src/ui/icon/sets from Iconify collections.
// Ported from WCPOS v2 packages/components/scripts/icons/build-sets.mjs (MIT, WCPOS), without svgr.
// Run with `pnpm --filter @tallyui/components icons:build` (needs the npm registry); commit the output.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Package pins are WCPOS v2's.
const FAMILIES = {
  tabler: { pkg: '@iconify-json/tabler@1.2.42', licenseFrom: '@tabler/icons@3.55.0', strokeFrom: '2', strokeTo: '1.5', note: 'Tabler strokes modified from width 2 to 1.5.' },
  hugeicons: { pkg: '@iconify-json/hugeicons@1.2.35', licenseFrom: '@hugeicons/core-free-icons@4.4.0' },
  phosphor: { pkg: '@iconify-json/ph@1.2.2', licenseFrom: '@phosphor-icons/core@2.1.1' },
};
const elements = { g: 'G', path: 'Path', circle: 'Circle', ellipse: 'Ellipse', line: 'Line', polyline: 'Polyline', polygon: 'Polygon', rect: 'Rect' };
const scripts = path.dirname(fileURLToPath(import.meta.url));
const iconDir = path.resolve(scripts, '../../src/ui/icon');
const sets = path.join(iconDir, 'sets');
const source = fs.readFileSync(path.join(iconDir, 'icon-set.tsx'), 'utf8');
const literal = source.match(/ICON_NAMES = \[([\s\S]*?)\] as const/)?.[1] ?? '';
const names = Array.from(literal.matchAll(/'([^']+)'/g), (match) => match[1]);
if (!names.length) throw new Error('No ICON_NAMES found in icon-set.tsx');
const licenses = ['# Icon sets', ''];
const licenseSections = [];
const capitalize = (name) => name[0].toUpperCase() + name.slice(1);

function bodyToJsx(body, label, used) {
  const lines = [];
  let depth = 3;
  for (const token of body.split(/(<[^>]+>)/)) {
    if (!token.trim()) continue;
    const tag = token.match(/^<(\/?)([^\s/>]+)([\s\S]*?)(\/?)>$/);
    if (!tag) throw new Error(`${label}: unexpected text: ${token}`);
    const [, closing, name, attributes, selfClosing] = tag;
    if (!Object.hasOwn(elements, name)) throw new Error(`${label}: unsupported element ${name}`);
    const component = elements[name];
    used.add(component);
    if (closing) depth--;
    let line = `${'  '.repeat(depth)}<${closing}${component}`;
    for (const [, attr, , value] of attributes.matchAll(/([^\s=]+)\s*=\s*(["'])(.*?)\2/g)) {
      if (attr.includes(':') || attr === 'style' || attr === 'class') throw new Error(`${label}: unsupported attribute ${attr}`);
      line += ` ${attr.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())}="${value}"`;
    }
    lines.push(line + (selfClosing ? ' />' : '>'));
    if (!closing && !selfClosing) depth++;
  }
  return lines.join('\n');
}

for (const [family, { pkg, licenseFrom, strokeFrom, strokeTo, note }] of Object.entries(FAMILIES)) {
  if (!licenseFrom) throw new Error(`${family}: missing licenseFrom`);
  const licenseFile = path.join(scripts, 'licenses', `${family}.txt`);
  if (!fs.existsSync(licenseFile)) throw new Error(`${family}: missing scripts/icons/licenses/${family}.txt`);
  licenseSections.push('', `## ${family}`, '', `Licence text from ${licenseFrom}:`, '', fs.readFileSync(licenseFile, 'utf8').trimEnd());
  const map = JSON.parse(fs.readFileSync(path.join(scripts, 'maps', `${family}.json`), 'utf8'));
  const missing = names.filter((name) => !Object.hasOwn(map, name));
  const extra = Object.keys(map).filter((name) => !names.includes(name));
  if (missing.length || extra.length) throw new Error(`${family} map: missing [${missing}], extra [${extra}]`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tallyui-icons-'));
  try {
    const stdout = execFileSync('npm', ['pack', pkg, '--silent', '--pack-destination', tmp, '--cache', path.join(tmp, 'cache')]);
    const tarball = path.join(tmp, stdout.toString().trim().split('\n').at(-1).trim());
    execFileSync('tar', ['-xzf', tarball, '-C', tmp]);
    const readJson = (file) => JSON.parse(fs.readFileSync(path.join(tmp, 'package', file), 'utf8'));
    const collection = readJson('icons.json');
    const manifest = readJson('package.json');
    const info = collection.info ?? readJson(manifest.iconSet.info);
    function iconData(key) {
      const alias = collection.aliases?.[key];
      if (alias) return { ...iconData(alias.parent), ...alias };
      const icon = collection.icons[key];
      if (!icon) throw new Error(`${family}: missing icon ${key}`);
      return icon;
    }

    const used = new Set();
    const functionName = (name) => capitalize(family) + capitalize(name);
    const functions = names.map((name) => {
      const key = map[name];
      const icon = iconData(key);
      if (icon.rotate || icon.hFlip || icon.vFlip) throw new Error(`${family}:${key}: unsupported rotation or flip`);
      const viewBox = [icon.left ?? 0, icon.top ?? 0, icon.width ?? collection.width, icon.height ?? collection.height].join(' ');
      const body = strokeFrom ? icon.body.replaceAll(`stroke-width="${strokeFrom}"`, `stroke-width="${strokeTo}"`) : icon.body;
      return `function ${functionName(name)}(props: SvgProps) {
  return (
    <Svg {...props} viewBox="${viewBox}">
${bodyToJsx(body, `${family}:${key}`, used)}
    </Svg>
  );
}`;
    });
    const output = `// Generated by scripts/icons/build-sets.mjs from ${pkg}; do not edit.
// ${info.name ?? family} (${manifest.license ?? info.license.title}), see ./NOTICE.md.
import Svg, { ${[...used].sort().join(', ')} } from 'react-native-svg';
import type { SvgProps } from 'react-native-svg';
import type { IconSet } from '../icon-set';

${functions.join('\n\n')}

/** ${capitalize(family)} glyphs by generic name (WCPOS v2's ${family} map). */
export const ${family}IconSet: Required<IconSet> = {
${names.map((name) => `  ${name}: ${functionName(name)},`).join('\n')}
};
`;
    fs.mkdirSync(sets, { recursive: true });
    fs.writeFileSync(path.join(sets, `${family}.tsx`), output);
    const licenseUrl = info.license.url ? ` (${info.license.url})` : '';
    licenses.push(`- ${family}: ${info.name} by ${info.author.name}, ${info.license.title}${licenseUrl}, from ${pkg}.`);
    if (note) licenses.push(`  - ${note}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
licenses.push('', 'Generated by packages/components/scripts/icons/build-sets.mjs, ported from WCPOS v2 (MIT, WCPOS).', ...licenseSections, '');
// A LICENSE* file in `files` stops pnpm pack from copying the root LICENSE.
fs.writeFileSync(path.join(sets, 'NOTICE.md'), licenses.join('\n'));
