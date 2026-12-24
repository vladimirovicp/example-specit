import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUNTIME_PATHS, readProjectFile, ensureDirectory } from '../../tools/site/prepare.mjs';
import { PILOT_ROUTES } from '../../tools/site/render.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export function fixtureProject() {
  const parent = ensureDirectory(ROOT, '.generated/test-fixtures');
  const root = mkdtempSync(join(parent, 'pilot-'));
  for (const path of [...Object.values(PILOT_ROUTES), ...RUNTIME_PATHS, 'src/assets/fonts/golos-text/OFL.txt', 'src/content/manifest.json', 'src/templates/page.html']) {
    const bytes = readProjectFile(ROOT, path);
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), bytes, { flag: 'wx' });
  }
  return root;
}

export function treePaths(root, prefix = '') {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    if (entry.isSymbolicLink()) throw new Error('test fixture: symbolic link');
    const path = prefix + entry.name;
    return entry.isDirectory() ? treePaths(root, path + '/') : [path];
  }).sort();
}

export function readTree(root) {
  return new Map(treePaths(root).map((path) => [path, readFileSync(join(root, path), /\.(html|css|js|svg)$/.test(path) ? 'utf8' : undefined)]));
}
