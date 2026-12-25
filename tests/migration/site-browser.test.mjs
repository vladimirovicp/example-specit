import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { registryFixture } from './registry-fixture.mjs';
import { buildSite } from '../../tools/site/build.mjs';
import { readOutput } from '../../tools/site/audit.mjs';
import { createOfflineBrowserHost } from '../../tools/migration/browser-host.mjs';

test('registry preview browser smoke: synthetic six-page package under a subdirectory', { timeout: 90000 }, async (t) => {
  const f = registryFixture(); f.addMaterial('additional', 'about/deep/index.html');
  const doc = f.addAsset(); const image = f.addAsset({ id: 'synthetic-image', image: true });
  f.write('src/content/site/bodies/with-assets.html', `<p>${doc.tag}</p>${image.tag}`);
  f.registry.materials[0].bodyPath = 'src/content/site/bodies/with-assets.html'; f.save();
  const built = await buildSite({ projectRoot: f.projectRoot, mode: 'preview' });
  const files = readOutput(built.buildRoot); const prefix = '/demo/deep/'; const sockets = new Set(); const failures = [];
  const mime = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', png: 'image/png', pdf: 'application/pdf', woff2: 'font/woff2', ttf: 'font/ttf' };
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    let path = url.pathname.startsWith(prefix) ? decodeURIComponent(url.pathname.slice(prefix.length)) : null;
    if (path === '' || path?.endsWith('/')) path += 'index.html';
    if (!files.has(path)) { if (!url.pathname.endsWith('/favicon.ico')) failures.push(url.pathname); response.writeHead(404); response.end(); return; }
    response.setHeader('Content-Type', mime[path.split('.').at(-1)] ?? 'application/octet-stream'); response.end(files.get(path));
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const host = createOfflineBrowserHost({ executablePath: process.env.MIGRATION_BROWSER_PATH ?? 'C:/Program Files/Yandex/YandexBrowser/Application/browser.exe',
    tempParent: process.env.MIGRATION_BROWSER_TEMP ?? join(process.env.LOCALAPPDATA ?? '', 'Temp', 'opencode') });
  let cdp; let contextId; let targetId;
  try {
    cdp = await host.start();
    ({ browserContextId: contextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true }));
    ({ targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: contextId }));
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params = {}) => cdp.send(method, params, sessionId);
    await send('Page.enable');
    for (const width of [360, 1440]) for (const page of built.pages) {
      await t.test(`${page.path} at ${width}px, local fonts/resources, no overflow`, async () => {
        const url = origin + prefix + page.path; host.assertUrlAllowed(url);
        await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        const navigation = await send('Page.navigate', { url }); assert.ok(!navigation.errorText);
        const result = await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true,
          expression: `(async () => { if (document.readyState !== 'complete') await new Promise(resolve => addEventListener('load', resolve, { once: true })); await document.fonts.ready; return { title: document.title, h1: document.querySelectorAll('h1').length, main: document.querySelectorAll('main').length, width: innerWidth, scroll: document.documentElement.scrollWidth, fonts: document.fonts.check('16px "Golos Text"'), images: [...document.images].map(image => ({ complete: image.complete, width: image.naturalWidth })), css: document.styleSheets.length, body: document.body.textContent }; })()` });
        assert.ok(!result.exceptionDetails); const value = result.result.value;
        assert.equal(value.h1, 1); assert.equal(value.main, 1); assert.equal(value.width, width);
        assert.ok(value.scroll <= width); assert.equal(value.fonts, true); assert.ok(value.css > 0);
        assert.ok(value.body.includes('Неполный предварительный просмотр'));
        assert.ok(value.images.every((item) => item.complete && item.width > 0));
      });
    }
    await t.test('no missing package resources; only own temporary processes are closed', async () => {
      assert.deepEqual(failures, []);
      await cdp.send('Target.closeTarget', { targetId }); targetId = null;
      await cdp.send('Target.disposeBrowserContext', { browserContextId: contextId }); contextId = null;
      assert.deepEqual(await host.closeOwned(), { state: 'closed', ownedRemaining: 0 });
      console.log(JSON.stringify({ pages: built.pages.length, widths: [360, 1440], prefix, product: host.info().product,
        rootExited: host.info().childExited, externalProxyRequestsDenied: host.info().deniedProxyRequests }));
    });
  } finally {
    if (cdp && targetId) try { await cdp.send('Target.closeTarget', { targetId }); } catch { /* report cleanup via host */ }
    if (cdp && contextId) try { await cdp.send('Target.disposeBrowserContext', { browserContextId: contextId }); } catch { /* report cleanup via host */ }
    await host.closeOwned(); for (const socket of sockets) socket.destroy(); await new Promise((resolve) => server.close(resolve));
  }
});
