import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync, lstatSync, renameSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { prepareRegistry, PROJECT_ROOT, ensureDirectory, readProjectFile } from './prepare.mjs';
import { readOutput, auditOutput } from './audit.mjs';
import { readBoundedFile, safeRelativePath } from '../migration/files.mjs';

const OWNER = 'spec002-staging-v1';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const relativePath = (root, path) => relative(root, path).replaceAll('\\', '/');
const manifest = (files) => [...files].map(([path, value]) => { const bytes = typeof value === 'string' ? Buffer.from(value) : value; return { path, size: bytes.length, sha256: sha(bytes) }; }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
function present(path) { try { return lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } }
function absent(path) { assert.ok(!present(path), 'build: target unexpectedly exists'); }
function verifyManifest(root, expected) {
  assert.ok(Array.isArray(expected) && expected.length, 'build: manifest required');
  assert.deepEqual(manifest(readOutput(root)), expected, 'build: files differ from recorded manifest');
}
function auditFonts(files, projectRoot) {
  const normalize = (text) => text.replace(/\s+/g, ' ').trim();
  const css = [...files].filter(([path]) => path.endsWith('.css')).map(([, body]) => body).join('\n');
  const license = readProjectFile(projectRoot, 'src/assets/fonts/golos-text/OFL.txt').toString('utf8');
  assert.equal(normalize(css.match(/\/\*!\s*@license\s*([\s\S]*?)\*\//)?.[1] ?? ''), normalize(license), 'build: full font license');
  const fonts = [...files].filter(([path]) => /\.(woff2|ttf)$/.test(path));
  assert.equal(fonts.length, 6, 'build: all local font weights/formats');
  for (const [path, bytes] of fonts) {
    const name = path.match(/^assets\/(GolosText-(?:Regular|SemiBold|Bold))-[\w-]+\.(woff2|ttf)$/);
    assert.ok(name, 'build: known font');
    assert.deepEqual(bytes, readProjectFile(projectRoot, `src/assets/fonts/golos-text/${name[1]}.${name[2]}`), 'build: original font bytes');
  }
}

export function parseBuildArgs(args) {
  assert.ok(args.length === 0 || (args.length === 1 && ['--mode=preview', '--mode=release'].includes(args[0])), 'build: use --mode=preview or --mode=release; no implicit publish');
  return args[0]?.slice('--mode='.length) ?? 'release';
}

export async function buildSite({ projectRoot = PROJECT_ROOT, mode = 'release' } = {}) {
  const prepared = await prepareRegistry({ projectRoot, mode });
  const runDir = mkdtempSync(join(ensureDirectory(projectRoot, '.generated/builds'), 'run-'));
  const buildRoot = join(runDir, 'dist'); mkdirSync(buildRoot);
  const { build } = await import('vite');
  await build({ configFile: false, envDir: false, root: prepared.siteRoot, cacheDir: join(prepared.runDir, 'vite-cache'),
    input: Object.fromEntries(prepared.pages.map((page) => [page.id, join(prepared.siteRoot, page.path)])),
    appType: 'mpa', base: './', publicDir: false,
    build: { outDir: buildRoot, emptyOutDir: false, sourcemap: false, assetsInlineLimit: 0 } });
  // href не является гарантией поставки бинарного документа: копирование явно и без перезаписи.
  for (const [path, bytes] of prepared.documents) {
    const parent = ensureDirectory(buildRoot, dirname(path).replaceAll('\\', '/'));
    writeFileSync(join(parent, path.split('/').at(-1)), bytes, { flag: 'wx' });
  }
  const files = readOutput(buildRoot);
  auditOutput(files, { pages: prepared.pages.map((page) => page.path), external: prepared.external, documents: prepared.documents });
  auditFonts(files, projectRoot);
  for (const bytes of prepared.images.values()) assert.ok([...files].some(([path, value]) => /\.(?:png|jpe?g|webp)$/.test(path) && Buffer.isBuffer(value) && value.equals(bytes)), 'build: original image bytes supplied');
  const report = { schemaVersion: 1, owner: OWNER, mode, claim: 'incomplete', scope: prepared.report.scope,
    buildPath: relativePath(projectRoot, buildRoot), registrySha256: prepared.report.registrySha256,
    htmlPages: prepared.pages.length, pendingMaterialIds: prepared.pendingMaterialIds, publishState: 'staging-only',
    outputAuditPassed: true, sourceRequests: 0, files: manifest(files) };
  const reportPath = relativePath(projectRoot, join(runDir, 'build-report.json'));
  writeFileSync(join(projectRoot, reportPath), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return { ...prepared, buildRoot, buildRunDir: runDir, report, reportPath };
}

// Нет CLI --publish. Применяется явно только к своей staging/своему dist, тесты — в отдельных fixture-корнях.
export function promoteStaging({ projectRoot = PROJECT_ROOT, reportPath, move = renameSync }) {
  safeRelativePath(reportPath);
  assert.match(reportPath, /^\.generated\/builds\/run-[\w-]+\/build-report\.json$/, 'build: owned staging report required');
  const json = (path) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readBoundedFile(projectRoot, path, 4 * 1024 * 1024)));
  const report = json(reportPath);
  assert.ok(report.schemaVersion === 1 && report.owner === OWNER && report.outputAuditPassed === true && report.publishState === 'staging-only' &&
    report.claim === 'incomplete' && report.mode === 'preview', 'build: known audited preview staging required');
  const prefix = reportPath.slice(0, reportPath.lastIndexOf('/'));
  assert.equal(report.buildPath, `${prefix}/dist`, 'build: contained staging path');
  const staging = join(projectRoot, report.buildPath); verifyManifest(staging, report.files);
  const dist = join(projectRoot, 'dist'); const activePath = '.generated/active-dist.json'; const active = join(projectRoot, activePath);
  const old = present(dist); const oldReceiptInfo = present(active);
  if (old) {
    assert.ok(old.isDirectory() && !old.isSymbolicLink() && oldReceiptInfo?.isFile() && !oldReceiptInfo.isSymbolicLink(), 'build: existing dist ownership receipt required');
    const previous = json(activePath);
    assert.ok(previous.schemaVersion === 1 && previous.owner === OWNER && previous.target === 'dist', 'build: existing dist ownership receipt');
    verifyManifest(dist, previous.files);
  } else assert.ok(!oldReceiptInfo, 'build: receipt without dist; do not adopt');
  const backupPath = mkdtempSync(join(ensureDirectory(projectRoot, '.generated/backups'), 'swap-'));
  const pendingReceipt = join(backupPath, 'new-active.json');
  writeFileSync(pendingReceipt, JSON.stringify({ schemaVersion: 1, owner: OWNER, target: 'dist', reportPath, files: report.files }, null, 2) + '\n', { flag: 'wx' });
  let oldMoved = false; let receiptMoved = false; let newMoved = false; let activeMoved = false;
  try {
    if (old) { move(dist, join(backupPath, 'dist')); oldMoved = true; }
    if (oldReceiptInfo) { move(active, join(backupPath, 'active-dist.json')); receiptMoved = true; }
    absent(dist); move(staging, dist); newMoved = true;
    absent(active); move(pendingReceipt, active); activeMoved = true;
  } catch {
    try {
      if (activeMoved) { absent(pendingReceipt); move(active, pendingReceipt); }
      if (newMoved) { verifyManifest(dist, report.files); absent(staging); move(dist, staging); }
      if (oldMoved) { absent(dist); move(join(backupPath, 'dist'), dist); }
      if (receiptMoved) { absent(active); move(join(backupPath, 'active-dist.json'), active); }
    } catch { throw Error('build: promotion failed; automatic restoration not confirmed, preserve dist/staging/backup for manual inspection'); }
    throw Error('build: promotion failed; previous state restored without deletion');
  }
  return { state: 'promoted', mode: report.mode, claim: 'incomplete', backupPath, dist };
}

if (import.meta.main) {
  try { const result = await buildSite({ mode: parseBuildArgs(process.argv.slice(2)) }); console.log(JSON.stringify({ ...result.report, reportPath: result.reportPath }, null, 2)); }
  catch { console.error('build: отказ; проверьте реестр, проверенные фрагменты и локальные свидетельства. Ничего не опубликовано, сеть источника не используется.'); process.exitCode = 1; }
}
