// Generates the ready-made icon sets in src/ui/icon/sets from Iconify collections.
// Ported from WCPOS v2 packages/components/scripts/icons/build-sets.mjs (MIT, WCPOS), without svgr.
// `pnpm --filter @tallyui/components icons:build` reads pinned devDependencies (no network).
// build-sets.test.ts fails when the committed sets differ from a fresh build.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// WCPOS v2's versions are pinned in packages/components/package.json devDependencies.
const FAMILIES = {
  tabler: { pkg: '@iconify-json/tabler', licenseFrom: '@tabler/icons@3.55.0', strokeFrom: '2', strokeTo: '1.5', note: 'Tabler strokes modified from width 2 to 1.5.' },
  hugeicons: { pkg: '@iconify-json/hugeicons', licenseFrom: '@hugeicons/core-free-icons@4.4.0' },
  phosphor: { pkg: '@iconify-json/ph', licenseFrom: '@phosphor-icons/core@2.1.1' },
};
const elements = { g: 'G', path: 'Path', circle: 'Circle', ellipse: 'Ellipse', line: 'Line', polyline: 'Polyline', polygon: 'Polygon', rect: 'Rect' };
const scripts = path.dirname(fileURLToPath(import.meta.url));
const iconDir = path.resolve(scripts, '../../src/ui/icon');
const sets = path.join(iconDir, 'sets');
const require = createRequire(import.meta.url);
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

export function buildSets() {
  const source = fs.readFileSync(path.join(iconDir, 'icon-set.tsx'), 'utf8');
  const literal = source.match(/ICON_NAMES = \[([\s\S]*?)\] as const/)?.[1] ?? '';
  const names = Array.from(literal.matchAll(/'([^']+)'/g), (match) => match[1]);
  if (!names.length) throw new Error('No ICON_NAMES found in icon-set.tsx');
  const licenses = ['# Icon sets', ''];
  const licenseSections = [];
  const files = {};

  for (const [family, { pkg: packageName, licenseFrom, note }] of Object.entries(FAMILIES)) {
    if (!licenseFrom) throw new Error(`${family}: missing licenseFrom`);
    const licenseFile = path.join(scripts, 'licenses', `${family}.txt`);
    if (!fs.existsSync(licenseFile)) throw new Error(`${family}: missing scripts/icons/licenses/${family}.txt`);
    licenseSections.push('', `## ${family}`, '', `Licence text from ${licenseFrom}:`, '', fs.readFileSync(licenseFile, 'utf8').trimEnd());
    const map = JSON.parse(fs.readFileSync(path.join(scripts, 'maps', `${family}.json`), 'utf8'));
    const missing = names.filter((name) => !Object.hasOwn(map, name));
    const extra = Object.keys(map).filter((name) => !names.includes(name));
    if (missing.length || extra.length) throw new Error(`${family} map: missing [${missing}], extra [${extra}]`);

    const readJson = (file, from = packageName) => JSON.parse(fs.readFileSync(require.resolve(`${from}/${file}`), 'utf8'));
    const familyCollection = readJson('icons.json');
    const manifest = readJson('package.json');
    const pkg = `${manifest.name}@${manifest.version}`;
    const info = familyCollection.info ?? readJson(manifest.iconSet.info);
    function iconData(collection, key) {
      const alias = collection.aliases?.[key];
      if (alias) return { ...iconData(collection, alias.parent), ...alias };
      const icon = collection.icons[key];
      if (!icon) throw new Error(`${family}: missing icon ${key}`);
      return icon;
    }

    const used = new Set();
    const credits = [];
    const functionName = (name) => capitalize(family) + capitalize(name);
    const functions = names.map((name) => {
      const qualified = map[name].includes(':');
      const [sourceFamily, key] = qualified ? map[name].split(':') : [family, map[name]];
      if (!Object.hasOwn(FAMILIES, sourceFamily)) throw new Error(`${family}: unknown source family ${sourceFamily}`);
      const { pkg: sourcePkg, strokeFrom, strokeTo } = FAMILIES[sourceFamily];
      const collection = qualified ? readJson('icons.json', sourcePkg) : familyCollection;
      if (qualified) {
        const sourceManifest = readJson('package.json', sourcePkg);
        const sourceInfo = collection.info ?? readJson(sourceManifest.iconSet.info, sourcePkg);
        credits.push(`  - ${name}: ${key} from ${sourceManifest.name}@${sourceManifest.version} (${sourceInfo.name}, ${sourceInfo.license.title}).`);
      }
      const icon = iconData(collection, key);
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
    files[`${family}.tsx`] = output;
    const licenseUrl = info.license.url ? ` (${info.license.url})` : '';
    licenses.push(`- ${family}: ${info.name} by ${info.author.name}, ${info.license.title}${licenseUrl}, from ${pkg}.`);
    if (note) licenses.push(`  - ${note}`);
    licenses.push(...credits);
  }
  licenses.push('', 'Generated by packages/components/scripts/icons/build-sets.mjs, ported from WCPOS v2 (MIT, WCPOS).', ...licenseSections, '');
  // A LICENSE* file in `files` stops pnpm pack from copying the root LICENSE.
  return { ...files, 'NOTICE.md': licenses.join('\n') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  fs.mkdirSync(sets, { recursive: true });
  for (const [file, contents] of Object.entries(buildSets())) fs.writeFileSync(path.join(sets, file), contents);
}
