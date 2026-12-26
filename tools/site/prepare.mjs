import assert from 'node:assert/strict';
import { lstatSync, readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractMain, renderPage, renderNavigation, validatePilotPages } from './render.mjs';

export const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const RUNTIME_PATHS = Object.freeze([
  'src/styles/main.scss', 'src/styles/_tokens.scss', 'src/styles/_layout.scss',
  'src/styles/_fonts.scss', 'src/styles/_base.scss',
  'src/styles/components/_news.scss', 'src/styles/components/_navigation.scss', 'src/styles/components/_documents.scss',
  'src/styles/components/_tables.scss',
  'src/scripts/main.js', 'src/scripts/navigation.js',
  ...['Regular', 'SemiBold', 'Bold'].flatMap((weight) => ['woff2', 'ttf'].map((format) => `src/assets/fonts/golos-text/GolosText-${weight}.${format}`)),
]);

export function assertRuntime(version = process.versions.node) {
  assert.match(version, /^24\.(?:1[2-9]|[2-9]\d|\d{3,})\.\d+$/, 'pilot: Node >=24.12.0 <25 required');
}

function safeParts(path) {
  assert.ok(typeof path === 'string' && !isAbsolute(path), 'path: relative path required');
  const parts = path.split('/');
  assert.ok(parts.every((part) => /^[\w.-]+$/.test(part) && !['.', '..'].includes(part) && !part.endsWith('.') &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)), 'path: unsafe component');
  return parts;
}

function directory(path) {
  const info = lstatSync(path);
  assert.ok(!info.isSymbolicLink(), 'filesystem: symbolic link not allowed');
  assert.ok(info.isDirectory(), 'filesystem: directory required');
}

export function ensureDirectory(root, relative) {
  directory(root);
  let current = root;
  for (const part of safeParts(relative)) {
    current = join(current, part);
    try { mkdirSync(current); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    directory(current);
  }
  return current;
}

export function readProjectFile(root, relative) {
  directory(root);
  const parts = safeParts(relative);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = lstatSync(current);
    assert.ok(!info.isSymbolicLink(), 'filesystem: symbolic link not allowed');
    assert.ok(index === parts.length - 1 ? info.isFile() : info.isDirectory(), 'filesystem: unexpected file type');
  }
  return readFileSync(current);
}

function writeNewFile(root, relative, bytes) {
  safeParts(relative);
  const parent = dirname(relative).replaceAll('\\', '/');
  if (parent !== '.') ensureDirectory(root, parent);
  writeFileSync(join(root, relative), bytes, { flag: 'wx' });
}

// Временный адаптер базы 001. Raw-снимки и новый сетевой контент сюда не принимаются.
export function preparePilot({ projectRoot = PROJECT_ROOT, mode = 'preview' } = {}) {
  assertRuntime();
  assert.equal(mode, 'preview', 'pilot: preview only, not a complete migration');
  const manifest = JSON.parse(readProjectFile(projectRoot, 'src/content/manifest.json').toString('utf8'));
  validatePilotPages(manifest.pages);
  const normalize = (text) => text.replaceAll('\r\n', '\n');
  const template = normalize(readProjectFile(projectRoot, 'src/templates/page.html').toString('utf8'));
  const inputs = new Map();
  for (const page of manifest.pages) {
    const original = normalize(readProjectFile(projectRoot, page.path).toString('utf8'));
    const html = renderPage(template, {
      title: `${page.title} — демонстрационный прототип института «Микроб»`,
      rootPrefix: '../'.repeat(page.path.split('/').length - 1) || './',
      navigation: renderNavigation(page.id, manifest.pages),
      body: extractMain(original),
    });
    assert.ok(html === original, `pilot: baseline mismatch ${page.path}; update the shared template deliberately`);
    inputs.set(page.path, html);
  }
  // Сначала проверяются/читаются все входы, только затем начинается запись.
  for (const path of RUNTIME_PATHS) inputs.set(path, readProjectFile(projectRoot, path));
  const parent = ensureDirectory(projectRoot, '.generated/pilots');
  const runDir = mkdtempSync(join(parent, 'run-'));
  const siteRoot = ensureDirectory(runDir, 'site');
  for (const [path, bytes] of inputs) writeNewFile(siteRoot, path, bytes);
  const external = new Set([
    ...manifest.sources.filter((s) => s.status === 'checked').map((s) => s.url),
    ...manifest.documents.filter((d) => d.availabilityStatus === 'available').map((d) => d.sourceUrl),
  ]);
  return { projectRoot, runDir, siteRoot, pages: manifest.pages, external, mode, claim: 'incomplete' };
}

// Новый конвейер явно отделён от переходного пилота и действующего dev/build.
export async function prepareRegistry(options = {}) {
  const { prepareRegistrySite } = await import('./prepare-registry.mjs');
  return prepareRegistrySite(options);
}
