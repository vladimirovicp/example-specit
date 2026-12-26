import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProjectFile, PROJECT_ROOT } from '../../tools/site/prepare.mjs';
import { renderHomeBody } from '../../tools/site/home.mjs';
import { reviewedFragment } from '../../tools/site/fragment.mjs';

const read = path => readProjectFile(PROJECT_ROOT, path);
const registry = JSON.parse(read('src/content/site/registry.json'));
const material = registry.materials.find(m => m.id === 'home');
const bytes = read(material.bodyPath), original = bytes.toString('utf8');
const projected = renderHomeBody(original);
const proof = JSON.parse(read('src/content/site/reviewed-baseline.json')).materials.find(m => m.id === 'home');

test('real home layout: existing reviewed bytes and source binding remain historical, not re-approved', () => {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), proof.bodySha256);
  assert.equal(material.contentState, 'reviewed'); assert.equal(material.contentExtent, 'excerpt');
  assert.equal(material.title, 'Главная'); assert.equal(material.targetPath, 'index.html');
  assert.equal(registry.uses.filter(u => u.materialId === 'home').length, 8);
  const capture = registry.captures.find(c => material.captureIds.includes(c.id));
  assert.equal(capture.retrievedAt, '2026-12-24'); assert.equal(capture.representation, 'browser-decoded-utf8');
  assert.equal(registry.snapshot.claim, 'incomplete');
});

test('real home layout: complete component bytes preserved, only news/update/about sequence changes', () => {
  const introStart = original.indexOf('<div class="home-introduction">');
  const intro = original.slice(introStart, original.indexOf('</div>', introStart) + 6);
  const sections = [...original.matchAll(/<section class="content-section home-news">[\s\S]*?<\/section>/g)].map(m => m[0]);
  assert.equal(sections.length, 2); assert.ok(intro.length > 500);
  assert.ok(projected.includes(sections[0] + sections[1])); assert.ok(projected.includes(intro));
  assert.ok(projected.indexOf(sections[1]) < projected.indexOf(intro));
  assert.equal((projected.match(/class="news-card"/g) ?? []).length, 6);
  assert.deepEqual([...projected.matchAll(/<time\b[^>]*datetime="([^"]+)"[^>]*>([^<]+)<\/time>/g)].map(m => [m[1], m[2]]),
    [...original.matchAll(/<time\b[^>]*datetime="([^"]+)"[^>]*>([^<]+)<\/time>/g)].map(m => [m[1], m[2]]));
});

test('real home layout: all eight exact references/IDs retained and only one known interface link added', () => {
  const uses = registry.uses.filter(u => u.materialId === 'home');
  const fragment = reviewedFragment(projected, ({ attrs }) => ({ href: attrs.href }));
  assert.equal(fragment.references.length, uses.length + 1);
  for (const use of uses) {
    const source = registry.captures.find(c => c.id === use.sourceCaptureId);
    assert.ok(fragment.references.some(r => r.id === use.contentId && r.value === new URL(use.originalHref, source.finalUrl).href));
  }
  assert.deepEqual(fragment.references.filter(r => r.id !== null), reviewedFragment(original, ({ attrs }) => ({ href: attrs.href })).references);
  assert.deepEqual(fragment.references.filter(r => r.id === null).map(r => r.value), ['./about/index.html']);
  assert.doesNotMatch(projected, /<h1\b|<img\b|<iframe\b|<script\b|<form\b/);
});
