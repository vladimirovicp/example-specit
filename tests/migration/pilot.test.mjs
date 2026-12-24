import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditOutput } from '../../tools/site/audit.mjs';
import { buildPilot, parsePilotArgs } from '../../tools/site/pilot.mjs';
import { assertRuntime } from '../../tools/site/prepare.mjs';
import { PILOT_ROUTES } from '../../tools/site/render.mjs';
import { fixtureProject, treePaths, readTree } from './helpers.mjs';

const pages = Object.values(PILOT_ROUTES);
function outputFixture() {
  const files = new Map(pages.map((path) => {
    const root = '../'.repeat(path.split('/').length - 1) || './';
    return [path, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${root}assets/site.css"><script type="module" src="${root}assets/site.js"></script><main id="main"><a href="${root}index.html#main">Главная</a></main>`];
  }));
  files.set('assets/site.css', 'body { color:black; }');
  files.set('assets/site.js', 'export {};');
  return files;
}

test('pilot: аудит проверяет все цели из подпапки и глубоких страниц', () => {
  auditOutput(outputFixture(), { pages });
});

for (const [label, change, error] of [
  ['нет страницы', (f) => f.delete('index.html'), /HTML/],
  ['лишняя страница', (f) => f.set('extra/index.html', '<!doctype html>'), /HTML/],
  ['raw-снимок', (f) => f.set('.migration/body.bin', Buffer.from('not a source')), /unexpected file/],
  ['реестр', (f) => f.set('registry.json', '{}'), /unexpected file/],
  ['нет CSS', (f) => f.delete('assets/site.css'), /missing target/],
  ['неизвестный внешний CSS', (f) => f.set('index.html', f.get('index.html').replace('./assets/site.css', 'https://example.invalid/site.css')), /external subresource/],
  ['корневой путь', (f) => f.set('index.html', f.get('index.html').replace('./assets/site.css', '/assets/site.css')), /relative local URL/],
  ['нет якоря', (f) => f.set('index.html', f.get('index.html').replace('#main', '#unknown')), /missing anchor/],
  ['неиспользуемый ресурс', (f) => f.set('assets/unused.js', 'export {};'), /unreferenced/],
]) test(`pilot: аудит отклоняет ${label}`, () => {
  const files = outputFixture();
  change(files);
  assert.throws(() => auditOutput(files, { pages }), error);
});

test('pilot: версия Node соответствует engines, не произвольному новому major', () => {
  for (const version of ['24.12.0', '24.24.0']) assertRuntime(version);
  for (const version of ['22.24.0', '24.11.9', '25.0.0', '26.13.1']) assert.throws(() => assertRuntime(version), /Node/);
});

test('pilot: нет скрытого release или неизвестных аргументов', () => {
  assert.equal(parsePilotArgs([]), 'preview');
  assert.equal(parsePilotArgs(['--mode=preview']), 'preview');
  for (const args of [['--mode=release'], ['--force'], ['--mode=preview', '--mode=preview']]) {
    assert.throws(() => parsePilotArgs(args), /arguments/);
  }
});

test('pilot: реальная MPA-сборка из нового root, без изменения прежнего dist', async () => {
  const projectRoot = fixtureProject();
  mkdirSync(join(projectRoot, 'dist'));
  const marker = join(projectRoot, 'dist/user-owned.txt');
  writeFileSync(marker, 'KEEP_THIS_TEST_MARKER');
  const result = await buildPilot({ projectRoot });
  assert.equal(result.report.mode, 'preview');
  assert.equal(result.report.claim, 'incomplete');
  assert.equal(result.report.cutoffAt, null);
  assert.equal(result.report.htmlPages, 5);
  assert.equal(readFileSync(marker, 'utf8'), 'KEEP_THIS_TEST_MARKER');
  assert.deepEqual(treePaths(join(projectRoot, 'dist')), ['user-owned.txt']);
  const files = readTree(result.buildRoot);
  auditOutput(files, { pages, external: result.external });
  assert.equal([...files.keys()].filter((p) => /\.(woff2|ttf)$/.test(p)).length, 6);
  assert.ok(!existsSync(join(result.buildRoot, 'report.json')));
  assert.ok(!treePaths(result.buildRoot).some((p) => /(^|\/)(src|specs|docs|node_modules|\.migration|\.generated)\//.test(p)));
  assert.deepEqual(JSON.parse(readFileSync(join(result.runDir, 'report.json'), 'utf8')), result.report);
});
