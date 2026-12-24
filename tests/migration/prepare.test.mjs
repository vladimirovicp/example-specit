import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, symlinkSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { preparePilot, RUNTIME_PATHS } from '../../tools/site/prepare.mjs';
import { fixtureProject, treePaths } from './helpers.mjs';

test('pilot: подготовка создаёт два независимых дерева, не перезаписывая исходники', () => {
  const projectRoot = fixtureProject();
  const original = readFileSync(join(projectRoot, 'index.html'));
  const first = preparePilot({ projectRoot });
  const second = preparePilot({ projectRoot });
  assert.notEqual(first.siteRoot, second.siteRoot);
  assert.deepEqual(readFileSync(join(projectRoot, 'index.html')), original);
  assert.equal(readFileSync(join(first.siteRoot, 'index.html'), 'utf8'), original.toString('utf8').replaceAll('\r\n', '\n'));
  assert.deepEqual(treePaths(first.siteRoot), [...first.pages.map((p) => p.path), ...RUNTIME_PATHS].sort());
  for (const path of RUNTIME_PATHS) {
    assert.deepEqual(readFileSync(join(first.siteRoot, path)), readFileSync(join(projectRoot, path)));
  }
  assert.equal(first.mode, 'preview');
  assert.equal(first.claim, 'incomplete');
  assert.ok(!existsSync(join(projectRoot, 'dist')));
});

test('pilot: лишние входные файлы и метаданные не копируются', () => {
  const projectRoot = fixtureProject();
  writeFileSync(join(projectRoot, 'src/scripts/unapproved.js'), 'export {};');
  writeFileSync(join(projectRoot, '.env'), 'SYNTHETIC_TEST_MARKER=not-a-secret');
  const result = preparePilot({ projectRoot });
  assert.ok(!treePaths(result.siteRoot).some((path) => /unapproved|\.env|manifest|templates/.test(path)));
});

test('pilot: неподдерживаемый режим отклоняется до записи', () => {
  const projectRoot = fixtureProject();
  assert.throws(() => preparePilot({ projectRoot, mode: 'release' }), /preview/);
  assert.ok(!existsSync(join(projectRoot, '.generated')));
});

test('pilot: изменение общей оболочки не теряется молча', () => {
  const projectRoot = fixtureProject();
  const path = join(projectRoot, 'about/index.html');
  writeFileSync(path, readFileSync(path, 'utf8').replace('Учебный статический прототип', 'Изменённый подвал'));
  assert.throws(() => preparePilot({ projectRoot }), /baseline mismatch/);
  assert.ok(!existsSync(join(projectRoot, '.generated')));
});

test('pilot: CRLF входных HTML нормализуется, содержание остаётся прежним', () => {
  const projectRoot = fixtureProject();
  const path = join(projectRoot, 'index.html');
  const original = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  writeFileSync(path, original.replaceAll('\n', '\r\n'));
  const result = preparePilot({ projectRoot });
  assert.equal(readFileSync(join(result.siteRoot, 'index.html'), 'utf8'), original);
});

test('pilot: junction источника отклоняется', () => {
  const projectRoot = fixtureProject();
  const scripts = join(projectRoot, 'src/scripts');
  const moved = join(projectRoot, 'src/original-scripts');
  renameSync(scripts, moved);
  symlinkSync(moved, scripts, 'junction');
  assert.throws(() => preparePilot({ projectRoot }), /symbolic link/);
  assert.ok(!existsSync(join(projectRoot, '.generated')));
});

test('pilot: junction выходного родителя отклоняется без записи в цель', () => {
  const projectRoot = fixtureProject();
  const target = join(projectRoot, 'news');
  const before = treePaths(target);
  symlinkSync(target, join(projectRoot, '.generated'), 'junction');
  assert.throws(() => preparePilot({ projectRoot }), /symbolic link/);
  assert.deepEqual(treePaths(target), before);
});
