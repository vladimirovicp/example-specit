import assert from 'node:assert/strict';
import { readdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { readProjectFile } from './prepare.mjs';
import { assertPagePath } from './render.mjs';
import { safeRelativePath } from '../migration/files.mjs';

const ORIGIN = 'https://prototype.invalid/prototype/';

export function readOutput(root, prefix = '') {
  const info = lstatSync(join(root, prefix));
  assert.ok(info.isDirectory() && !info.isSymbolicLink(), 'dist: directory, no symlinks');
  const files = new Map();
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), 'dist: no symlinks');
    const path = prefix + entry.name;
    if (entry.isDirectory()) {
      for (const pair of readOutput(root, path + '/')) files.set(...pair);
    } else {
      const bytes = readProjectFile(root, path);
      files.set(path, /\.(html|css|js|svg)$/.test(path) ? bytes.toString('utf8') : bytes);
    }
  }
  return files;
}

// Прежний файловый контракт вынесен без ослабления. Не универсальный HTML/sanitizer-аудит.
export function auditOutput(files, { pages, external = new Set(), documents = new Map(), htmlSetLabel = 'dist: exactly expected HTML' }) {
  assert.ok(files instanceof Map && files.size, 'dist: nonempty Map');
  assert.ok(Array.isArray(pages) && pages.length && new Set(pages.map((p) => p.toLowerCase())).size === pages.length, 'dist: unique expected paths');
  for (const path of pages) assertPagePath(path);
  assert.deepEqual([...files.keys()].filter((p) => p.endsWith('.html')).sort(), [...pages].sort(), htmlSetLabel);
  assert.ok(documents instanceof Map, 'dist: explicit document Map required');
  for (const [path, bytes] of documents) {
    safeRelativePath(path);
    assert.ok(path.startsWith('files/') && /\.(?:pdf|docx?|odt|rtf|xlsx?|ods)$/i.test(path) && Buffer.isBuffer(bytes), 'dist: approved document path/bytes');
    assert.deepEqual(files.get(path), bytes, 'dist: document missing or modified');
  }
  assert.equal(new Set([...files.keys()].map((path) => path.toLowerCase())).size, files.size, 'dist: case-colliding paths');
  const used = new Set();
  for (const [path, body] of files) {
    assert.ok(pages.includes(path) || documents.has(path) || /^assets\/[\w.-]+\.(?:css|js|png|jpe?g|svg|webp|avif|ico|woff2|ttf)$/.test(path), `dist: unexpected file ${path}`);
    assert.ok(!/(?:^|\/)(?:\.git|\.specify|specs|docs|tests|src|node_modules)(?:\/|$)/.test(path), 'dist: service directory');
    if (/\.(?:html|css|js|svg)$/.test(path)) {
      assert.equal(typeof body, 'string', 'dist: text resource');
      assert.ok(!body.includes('\ufffd'), 'dist: replacement character');
      assert.ok(!/-----BEGIN [^-]*PRIVATE KEY-----|\bAKIA[A-Z0-9]{16}\b|\bsk-[A-Za-z0-9]{24,}\b/.test(body), 'dist: secret-like content');
    }
  }
  function local(value, from, anchor = false) {
    assert.ok(value && value !== '#' && !/^[a-z][\w+.-]*:|^\/|[\\\s]/i.test(value), 'dist: relative local URL');
    const url = new URL(value, new URL(from, ORIGIN));
    assert.ok(url.href.startsWith(ORIGIN) && !url.search, 'dist: contained URL');
    const path = decodeURIComponent(url.pathname.slice(new URL(ORIGIN).pathname.length));
    assert.ok(files.has(path), `dist: missing target ${path}`);
    if (anchor) { assert.ok(pages.includes(path) || documents.has(path), 'dist: link to HTML or approved document'); if (documents.has(path)) used.add(path); }
    else { assert.ok(path.startsWith('assets/'), 'dist: bundled resource'); used.add(path); }
    if (url.hash) {
      assert.ok(pages.includes(path), 'dist: document fragment needs separate review');
      const id = decodeURIComponent(url.hash.slice(1));
      assert.ok([...files.get(path).matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].some((m) => m[1] === id), 'dist: missing anchor');
    }
  }
  for (const page of pages) {
    const html = files.get(page);
    assert.match(html, /<!doctype html>/i, 'dist: HTML doctype');
    assert.match(html, /charset=["']?utf-8/i, 'dist: UTF-8');
    assert.ok(!/\.scss(?:["'?]|$)/.test(html), 'dist: no source SCSS');
    let css = 0, js = 0;
    for (const tag of html.matchAll(/<(a|link|script|img)\b[^>]*>/gi)) {
      const value = tag[0].match(/\b(?:href|src)\s*=\s*["']([^"']+)["']/i)?.[1].replaceAll('&amp;', '&');
      assert.ok(value, 'dist: resource/link URL');
      if (/^https:\/\//.test(value)) {
        assert.equal(tag[1].toLowerCase(), 'a', 'dist: no external subresource');
        assert.ok(external.has(value), 'dist: external URL in registry');
      } else local(value, page, tag[1].toLowerCase() === 'a');
      if (tag[1].toLowerCase() === 'link' && /rel=["']stylesheet["']/.test(tag[0])) css++;
      if (tag[1].toLowerCase() === 'script') js++;
    }
    assert.ok(css && js, 'dist: CSS and JS connected');
  }
  for (const [path, body] of files) {
    if (path.endsWith('.css')) {
      assert.ok(!/@import\b/.test(body), 'dist: no CSS import');
      for (const match of body.matchAll(/url\(\s*["']?([^\s"')]+)["']?\s*\)/g)) local(match[1], path);
    }
    if (path.endsWith('.js')) for (const m of body.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g)) local(m[1], path);
  }
  for (const path of files.keys()) if (path.startsWith('assets/')) assert.ok(used.has(path), 'dist: unreferenced asset');
  for (const path of documents.keys()) assert.ok(used.has(path), 'dist: unreferenced document');
}
