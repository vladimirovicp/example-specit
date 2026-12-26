import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { get } from 'node:http';
import { buildSite, promoteStaging, parseBuildArgs } from '../../tools/site/build.mjs';
import { startSiteDev, parseDevArgs } from '../../tools/site/dev.mjs';
import { registryFixture } from './registry-fixture.mjs';

test('registry dev: explicit local review port, no arbitrary host/flags or silent fallback',()=>{
  assert.equal(parseDevArgs([]),5173);assert.equal(parseDevArgs(['--port=5174']),5174);
  for(const args of [['--host=0.0.0.0'],['--port=0'],['--port=65536'],['--port=abc'],['--port=05174'],['--port=5174','--port=5175'],['--open']])assert.throws(()=>parseDevArgs(args),/dev:/);
});

test('registry build: six-page staging with explicit binary documents and small non-inline image', async () => {
  const f = registryFixture(); f.addMaterial('additional', 'about/deep/index.html');
  const doc = f.addAsset(); const image = f.addAsset({ id: 'synthetic-image', image: true });
  writeFileSync(join(f.projectRoot, f.registry.materials[0].bodyPath), `<p>${doc.tag}</p>${image.tag}`); f.save();
  const built = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' });
  assert.equal(built.report.htmlPages, 6); assert.equal(built.report.claim, 'incomplete');
  assert.deepEqual(readFileSync(join(built.buildRoot, doc.asset.documentTargetPath)), doc.bytes);
  assert.ok(built.report.files.some((file) => file.path.endsWith('.png')));
  assert.ok(!readFileSync(join(built.buildRoot, 'index.html'), 'utf8').includes('data:image'));
  assert.ok(!built.report.files.some((file) => /\.migration|registry\.json|\.scss|\.map$|history|report\.json/.test(file.path)));
  assert.ok(!existsSync(join(f.projectRoot, 'dist')));
  assert.equal(built.report.publishState, 'staging-only');
});

test('registry build: release default/unknown flags fail instead of implicit preview', async () => {
  const f = registryFixture(); await assert.rejects(() => buildSite({ projectRoot: f.projectRoot }), /release/);
  assert.equal(parseBuildArgs([]), 'release'); assert.equal(parseBuildArgs(['--mode=preview']), 'preview');
  for (const args of [['--outDir=dist'], ['--publish'], ['--mode=unknown'], ['--mode=preview', '--mode=preview']]) assert.throws(() => parseBuildArgs(args), /build:/);
  assert.ok(!existsSync(join(f.projectRoot, '.generated/builds')));
});

test('registry promote: explicit first handoff and replacement preserve old dist and receipt in backup', async () => {
  const f = registryFixture(); const first = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' });
  const firstHtml = readFileSync(join(first.buildRoot, 'index.html'));
  const handed = promoteStaging({ projectRoot: f.projectRoot, reportPath: first.reportPath });
  assert.equal(handed.state, 'promoted'); assert.deepEqual(readFileSync(join(f.projectRoot, 'dist/index.html')), firstHtml);
  writeFileSync(join(f.projectRoot, f.registry.materials[0].bodyPath), '<p>Second synthetic fixture revision.</p>');
  const second = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' });
  const next = promoteStaging({ projectRoot: f.projectRoot, reportPath: second.reportPath });
  assert.deepEqual(readFileSync(join(next.backupPath, 'dist/index.html')), firstHtml);
  assert.match(readFileSync(join(f.projectRoot, 'dist/index.html'), 'utf8'), /Second synthetic fixture revision/);
  assert.ok(existsSync(join(next.backupPath, 'active-dist.json')));
  await assert.rejects(async () => promoteStaging({ projectRoot: f.projectRoot, reportPath: second.reportPath }));
});

test('registry promote: unknown legacy dist or modified staging is never adopted/overwritten', async () => {
  const f = registryFixture(); const built = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' });
  mkdirSync(join(f.projectRoot, 'dist')); writeFileSync(join(f.projectRoot, 'dist/keep.txt'), 'unrelated local fixture');
  assert.throws(() => promoteStaging({ projectRoot: f.projectRoot, reportPath: built.reportPath }), /ownership|receipt/);
  assert.equal(readFileSync(join(f.projectRoot, 'dist/keep.txt'), 'utf8'), 'unrelated local fixture');
  const other = registryFixture(); const changed = await buildSite({ projectRoot: other.projectRoot, mode: 'preview' });
  writeFileSync(join(changed.buildRoot, 'unexpected.txt'), 'must not be adopted');
  assert.throws(() => promoteStaging({ projectRoot: other.projectRoot, reportPath: changed.reportPath }), /manifest|unexpected|files/);
  assert.ok(!existsSync(join(other.projectRoot, 'dist')));
});

test('registry promote: failed new-directory move restores previous dist/receipt, without deletes', async () => {
  const f = registryFixture(); const first = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' });
  promoteStaging({ projectRoot: f.projectRoot, reportPath: first.reportPath });
  const before = readFileSync(join(f.projectRoot, 'dist/index.html'));
  const receipt = readFileSync(join(f.projectRoot, '.generated/active-dist.json'));
  const second = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' });
  let failed = false;
  assert.throws(() => promoteStaging({ projectRoot: f.projectRoot, reportPath: second.reportPath, move: (from, to) => {
    if (!failed && from === second.buildRoot) { failed = true; throw Error('synthetic move failure'); }
    renameSync(from, to);
  } }), /restored/);
  assert.deepEqual(readFileSync(join(f.projectRoot, 'dist/index.html')), before);
  assert.deepEqual(readFileSync(join(f.projectRoot, '.generated/active-dist.json')), receipt);
  assert.ok(existsSync(second.buildRoot));
});

test('registry dev: isolated fixture only, bound to loopback, closes only own server', { timeout: 30000 }, async () => {
  const f = registryFixture(); const dev = await startSiteDev({ projectRoot: f.projectRoot, port: 0 });
  try {
    const address = dev.server.httpServer.address(); assert.equal(address.address, '127.0.0.1');
    const body = await new Promise((resolve, reject) => get(`http://127.0.0.1:${address.port}/about/index.html`, (response) => {
      let html = ''; response.setEncoding('utf8'); response.on('data', (part) => { html += part; }); response.on('end', () => resolve(html));
    }).on('error', reject));
    assert.match(body, /Неполный предварительный просмотр/);
    assert.ok(dev.server.config.cacheDir.startsWith(dev.runDir.replaceAll('\\', '/')));
    const privatePath = join(f.projectRoot, '.migration/snapshots/fixture-home/body.bin').replaceAll('\\', '/');
    const denied = await new Promise((resolve, reject) => get(`http://127.0.0.1:${address.port}/@fs/${privatePath}`, (response) => {
      response.resume(); response.on('end', () => resolve(response.statusCode));
    }).on('error', reject));
    assert.ok(denied === 403 || denied === 404);
  } finally { await dev.closeOwned(); }
  assert.equal(dev.server.httpServer.listening, false);
});

test('registry promote: receipt handoff failure restores both old files and new staging', async () => {
  const f = registryFixture(); const first = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' });
  promoteStaging({ projectRoot: f.projectRoot, reportPath: first.reportPath });
  const before = readFileSync(join(f.projectRoot, 'dist/index.html'));
  const active = join(f.projectRoot, '.generated/active-dist.json'); const receipt = readFileSync(active);
  const second = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' }); let failed = false;
  assert.throws(() => promoteStaging({ projectRoot: f.projectRoot, reportPath: second.reportPath, move: (from, to) => {
    if (!failed && from.endsWith('new-active.json') && to === active) { failed = true; throw Error('synthetic receipt handoff failure'); }
    renameSync(from, to);
  } }), /previous state restored/);
  assert.equal(failed, true);
  assert.deepEqual(readFileSync(join(f.projectRoot, 'dist/index.html')), before);
  assert.deepEqual(readFileSync(active), receipt); assert.ok(existsSync(second.buildRoot));
});

test('registry promote: restoration failure is explicit; backup and staging remain for inspection', async () => {
  const f = registryFixture(); const first = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' });
  promoteStaging({ projectRoot: f.projectRoot, reportPath: first.reportPath });
  const before = readFileSync(join(f.projectRoot, 'dist/index.html'));
  const second = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' }); let backupDist;
  assert.throws(() => promoteStaging({ projectRoot: f.projectRoot, reportPath: second.reportPath, move: (from, to) => {
    if (from === join(f.projectRoot, 'dist')) backupDist = to;
    if (from === second.buildRoot || from === backupDist) throw Error('synthetic move/restoration failure');
    renameSync(from, to);
  } }), /restoration not confirmed/);
  assert.deepEqual(readFileSync(join(backupDist, 'index.html')), before);
  assert.ok(existsSync(join(backupDist, '..', 'active-dist.json')));
  assert.ok(existsSync(join(backupDist, '..', 'new-active.json')));
  assert.ok(existsSync(second.buildRoot)); assert.ok(!existsSync(join(f.projectRoot, 'dist')));
});
