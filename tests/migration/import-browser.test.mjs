import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createOfflineBrowserHost } from '../../tools/migration/browser-host.mjs';
import { createInertParser } from '../../tools/migration/inert-parser.mjs';
import { projectContent } from '../../tools/migration/import.mjs';

test('real inert HTML import, no source fetch or resource execution', { timeout: 60000 }, async (t) => {
  let requests = 0;
  const server = createServer((_request, response) => { requests++; response.end('must never be requested'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/must-not-load`;
  const host = createOfflineBrowserHost({ executablePath: process.env.MIGRATION_BROWSER_PATH ?? 'C:/Program Files/Yandex/YandexBrowser/Application/browser.exe',
    tempParent: process.env.MIGRATION_BROWSER_TEMP ?? join(process.env.LOCALAPPDATA ?? '', 'Temp', 'opencode') });
  const parser = createInertParser({ host }); let closed = false;
  try {
    await t.test('entity parsing, Cyrillic, table and exact anchors survive as inert data', async () => {
      const parsed = await parser.parse('<!doctype html><html lang="ru"><title>Test &amp; title</title><main id="content"><h1 id="top">\u041f\u0440\u0438\u0432\u0435\u0442 &lt; test</h1><table><tr><th id="c" scope="col">Column</th><td headers="c">Value</td></tr></table><a href="#top">Back</a></main></html>', '#content');
      const result = projectContent(parsed, 'https://www.microbe.ru/synthetic/');
      assert.equal(parsed.title, 'Test & title');
      assert.ok(result.html.includes('\u041f\u0440\u0438\u0432\u0435\u0442 &lt; test'));
      assert.match(result.html, /<tbody>/); assert.match(result.html, /headers="c"/);
      assert.equal(parsed.activeBodyNodes, 0);
      assert.equal(result.issues.length, 0);
    });
    await t.test('active scripts/handlers/frames/styles/resources are not executed or loaded', async () => {
      const raw = `<main id="content"><p onclick="document.body.textContent='UNSAFE'">Kept</p><script>document.body.textContent='UNSAFE';fetch(${JSON.stringify(url)})</script><img src="${url}" onerror="fetch('${url}')" alt="Alt"><iframe src="${url}" srcdoc="&lt;script&gt;parent.document.body.textContent='UNSAFE'&lt;/script&gt;"></iframe><link rel="stylesheet" href="${url}"></main>`;
      const parsed = await parser.parse(raw, '#content'); const result = projectContent(parsed, 'https://www.microbe.ru/synthetic/');
      assert.equal(parsed.activeBodyNodes, 0); assert.equal(requests, 0);
      assert.ok(!/<script|<iframe|<img|onclick|UNSAFE|onerror/.test(result.html));
      assert.ok(result.issues.length > 0);
      assert.ok(result.references.some((reference) => reference.resolvedUrl === url));
    });
    for (const [label, raw, selector, code] of [
      ['missing root', '<p>text</p>', '#absent', 'content-selection-not-unique'],
      ['two roots', '<main>One</main><main>Two</main>', 'main', 'content-selection-not-unique'],
      ['invalid selector', '<main>text</main>', '[', 'invalid-content-selector'],
    ]) await t.test(label, async () => {
      const result = await parser.parse(raw, selector);
      assert.equal(result.root, null); assert.ok(result.issues.some((issue) => issue.code === code));
    });
    await t.test('unknown/numeric entity and base/refresh become issues, not silent normalization', async () => {
      const parsed = await parser.parse('<base href="https://other.invalid/"><meta http-equiv="refresh" content="0;url=https://other.invalid/"><main>&madeup; &#0; &amp;known;</main>', 'main');
      for (const code of ['unresolved-entity', 'invalid-entity', 'base-element-review-required', 'refresh-omitted']) assert.ok(parsed.issues.some((issue) => issue.code === code));
      assert.equal(requests, 0);
    });
    await t.test('normal exit, zero loopback source requests, own temporary profile', async () => {
      assert.deepEqual(await parser.closeOwned(), { state: 'closed', ownedRemaining: 0 }); closed = true;
      assert.equal(requests, 0); assert.equal(host.info().forcedTermination, false);
      console.log(JSON.stringify({ product: host.info().product, sourceRequests: requests, childExited: host.info().childExited,
        externalProxyRequestsDenied: host.info().deniedProxyRequests, profileRetained: true }));
    });
  } finally {
    if (!closed) await parser.closeOwned();
    server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  }
});
