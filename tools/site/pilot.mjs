import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { preparePilot, readProjectFile, PROJECT_ROOT } from './prepare.mjs';
import { auditOutput, readOutput } from './audit.mjs';

export function parsePilotArgs(args) {
  assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--mode=preview'),
    'pilot arguments: only --mode=preview is supported; complete migration is not implemented');
  return 'preview';
}

export async function buildPilot({ projectRoot = PROJECT_ROOT, mode = 'preview' } = {}) {
  const prepared = preparePilot({ projectRoot, mode });
  const buildRoot = join(prepared.runDir, 'build');
  mkdirSync(buildRoot); // Новый пустой каталог; никакого удаления/замены существующего dist.
  const { build } = await import('vite');
  await build({
    configFile: false,
    envDir: false,
    root: prepared.siteRoot,
    input: Object.fromEntries(prepared.pages.map((page) => [page.id, join(prepared.siteRoot, page.path)])),
    appType: 'mpa',
    base: './',
    publicDir: false,
    build: { outDir: buildRoot, emptyOutDir: false, sourcemap: false },
  });
  const files = readOutput(buildRoot);
  auditOutput(files, { pages: prepared.pages.map((p) => p.path), external: prepared.external });
  const normalize = (s) => s.replace(/\s+/g, ' ').trim();
  const css = [...files].filter(([path]) => path.endsWith('.css')).map(([, body]) => body).join('\n');
  const embedded = css.match(/\/\*!\s*@license\s*([\s\S]*?)\*\//)?.[1];
  const license = readProjectFile(projectRoot, 'src/assets/fonts/golos-text/OFL.txt').toString('utf8');
  assert.equal(normalize(embedded ?? ''), normalize(license), 'pilot: full font license preserved');
  const fonts = [...files].filter(([path]) => /\.(woff2|ttf)$/.test(path));
  assert.equal(fonts.length, 6, 'pilot: all font weights/formats');
  for (const [path, bytes] of fonts) {
    const name = path.match(/^assets\/(GolosText-(?:Regular|SemiBold|Bold))-[\w-]+\.(woff2|ttf)$/);
    assert.ok(name, 'pilot: known font');
    assert.deepEqual(bytes, readProjectFile(projectRoot, `src/assets/fonts/golos-text/${name[1]}.${name[2]}`), 'pilot: original font bytes');
  }
  const report = {
    mode: 'preview', claim: 'incomplete', scope: 'five-page-offline-pilot', cutoffAt: null,
    nodeVersion: process.versions.node,
    htmlPages: prepared.pages.length, outputFiles: files.size,
    baselineHtmlEqual: true, outputAuditPassed: true,
    migratedFullSite: false, newSourceRequests: 0,
  };
  writeFileSync(join(prepared.runDir, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return { ...prepared, buildRoot, report };
}

if (import.meta.main) {
  try {
    const result = await buildPilot({ mode: parsePilotArgs(process.argv.slice(2)) });
    console.log(JSON.stringify({ ...result.report, buildPath: relative(PROJECT_ROOT, result.buildRoot).replaceAll('\\', '/') }, null, 2));
  } catch (error) {
    console.error(`Pilot failed: ${error.message}`);
    process.exitCode = 1;
  }
}
