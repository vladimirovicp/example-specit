import assert from 'node:assert/strict';
import { posix } from 'node:path';

const TOKENS = new Map([['TITLE', 1], ['ROOT', 3], ['NAVIGATION', 1], ['BODY', 1]]);
export const PILOT_ROUTES = Object.freeze({
  home: 'index.html',
  news: 'news/index.html',
  'news-kyrgyzstan': 'news/kyrgyzstan-courses/index.html',
  about: 'about/index.html',
  education: 'sveden/index.html',
});
const NAVIGATION_IDS = ['home', 'news', 'about', 'education'];

export function escapeText(text) {
  assert.equal(typeof text, 'string', 'template: text must be a string');
  return text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

export function assertPagePath(path) {
  assert.equal(typeof path, 'string', 'path: string required');
  assert.match(path, /^(?:[a-z0-9][a-z0-9-]*\/)*index\.html$/, 'path: relative lowercase HTML path required');
  assert.ok(!path.split('/').some((part) => /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)), 'path: reserved name');
  return path;
}

export function validatePilotPages(pages) {
  assert.ok(Array.isArray(pages) && pages.length === Object.keys(PILOT_ROUTES).length, 'pilot pages: exact baseline required');
  const ids = new Set();
  for (const page of pages) {
    assert.ok(page && typeof page.id === 'string' && !ids.has(page.id), 'pilot pages: unique ID');
    assert.equal(page.path, PILOT_ROUTES[page.id], 'pilot pages: unchanged route');
    assertPagePath(page.path);
    assert.ok(typeof page.title === 'string' && page.title.trim(), 'pilot pages: title required');
    ids.add(page.id);
  }
  assert.deepEqual([...ids].sort(), Object.keys(PILOT_ROUTES).sort(), 'pilot pages: baseline IDs required');
}

export function renderNavigation(pageId, pages) {
  validatePilotPages(pages);
  const current = pages.find((page) => page.id === pageId);
  assert.ok(current, 'pilot page: unknown current ID');
  return NAVIGATION_IDS.map((id) => {
    const page = pages.find((item) => item.id === id);
    const relative = posix.relative(posix.dirname(current.path), page.path);
    const href = relative.startsWith('../') ? relative : './' + relative;
    const selected = id === pageId ? ' aria-current="page"' : '';
    return `        <li><a class="site-navigation__link" href="${href}"${selected}>${escapeText(page.title)}</a></li>`;
  }).join('\n');
}

// Только пять доверенных HTML проекта; это не parser/sanitizer для исходного сайта.
export function extractMain(document) {
  assert.equal(typeof document, 'string', 'main: document required');
  const blocks = [...document.matchAll(/^  <main\b[^>]*>[\s\S]*?^  <\/main>/gm)];
  assert.equal(blocks.length, 1, 'main: exactly one block required');
  assert.equal((document.match(/<main\b/g) ?? []).length, 1, 'main: no duplicate opening');
  assert.equal((document.match(/<\/main>/g) ?? []).length, 1, 'main: no duplicate closing');
  return blocks[0][0];
}

export function renderPage(template, { title, rootPrefix, navigation, body, registryPreview = false }) {
  assert.equal(typeof template, 'string', 'template: string required');
  assert.match(rootPrefix, /^(?:\.\/|(?:\.\.\/)+)$/, 'template: relative prefix required');
  assert.ok(typeof navigation === 'string' && typeof body === 'string', 'template: trusted HTML strings required');
  assert.equal(typeof registryPreview, 'boolean', 'template: explicit registry preview flag');
  if (registryPreview) {
    const header = 'Демонстрационный прототип. Содержание сокращено для обсуждения.';
    const footer = 'Содержание неполное. Полная миграция и публичный запуск на этом этапе не выполняются.';
    assert.ok(template.includes(header) && template.includes(footer), 'template: known prototype notices required');
    // Только собственный каркас ДО вставки содержимого: цитаты/строки материала не переписываются.
    template = template.replace(header, 'Демонстрационный прототип. Перенос содержания не завершён.')
      .replace(footer, 'Содержание неполное. Полнота переноса и официальный запуск не подтверждены.');
  }
  const counts = new Map();
  const stripped = template.replace(/\{\{([\s\S]*?)\}\}/g, (_, token) => {
    assert.ok(TOKENS.has(token), 'template: unknown token');
    counts.set(token, (counts.get(token) ?? 0) + 1);
    return '';
  });
  assert.ok(!stripped.includes('{{') && !stripped.includes('}}'), 'template: malformed token');
  for (const [token, count] of TOKENS) assert.equal(counts.get(token), count, `template: invalid count for ${token}`);
  const fields = { TITLE: escapeText(title), ROOT: rootPrefix, NAVIGATION: navigation, BODY: body };
  return template.replace(/\{\{([A-Z]+)\}\}/g, (_, token) => fields[token]);
}
