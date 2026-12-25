import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createBrowserTransport } from '../../tools/migration/browser-transport.mjs';
import { createOfflineBrowserHost } from '../../tools/migration/browser-host.mjs';
import { TRANSPORT_POLICY } from '../../tools/migration/collect.mjs';

const EXE = process.env.MIGRATION_BROWSER_PATH ?? 'C:/Program Files/Yandex/YandexBrowser/Application/browser.exe';
const TEMP = process.env.MIGRATION_BROWSER_TEMP ?? join(process.env.LOCALAPPDATA ?? '', 'Temp', 'opencode');
const PREFIX = Buffer.from('<!doctype html><meta charset="windows-1251"><p>');
const RUSSIAN = Buffer.from([207, 240, 232, 226, 229, 242]);
const BODY = Buffer.concat([PREFIX, RUSSIAN, Buffer.from('</p><script>fetch("/unwanted-script")</script><img src="/unwanted-image"><link rel="stylesheet" href="/unwanted-css"><iframe src="/unwanted-frame"></iframe><meta http-equiv="refresh" content="0;url=/unwanted-refresh">')]);

test('real local browser: isolated bounded reader, no live-source permission', { timeout: 60000 }, async (t) => {
  const hits = []; const cookies = []; const sockets = new Set(); let streamedBytes = 0;
  const server = createServer((request, response) => {
    hits.push(request.url); cookies.push(request.headers.cookie ?? null);
    response.setHeader('Content-Type', 'text/html; charset=cp1251');
    if (request.url === '/redirect') { response.writeHead(302, { Location: '/redirect-target' }); response.end(); return; }
    if (request.url === '/attachment') { response.setHeader('Content-Disposition', 'attachment; filename=synthetic.html'); response.end(BODY); return; }
    if (request.url === '/auth') { response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="synthetic"' }); response.end(); return; }
    if (request.url === '/hang') return;
    if (request.url === '/stream') {
      response.flushHeaders();
      const interval = setInterval(() => { streamedBytes += 8192; response.write(Buffer.alloc(8192, 65)); }, 25);
      response.on('close', () => clearInterval(interval)); return;
    }
    response.setHeader('Set-Cookie', 'synthetic_cookie=not-a-secret; Path=/'); response.end(BODY);
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.on('clientError', (_error, socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const urls = ['/synthetic', '/second', '/redirect', '/attachment', '/auth', '/stream', '/hang'].map((path) => origin + path);
  const tlsUrl = origin.replace('http:', 'https:') + '/synthetic';
  const host = createOfflineBrowserHost({ executablePath: EXE, tempParent: TEMP });
  const transport = createBrowserTransport({ host, allowedUrls: [...urls, tlsUrl], requestTimeoutMs: 2000 });
  const read = (url, signal = new AbortController().signal) => transport.openDocument({ url, method: 'GET', policy: TRANSPORT_POLICY, signal });
  let closed = false;
  try {
    await transport.start(TRANSPORT_POLICY);
    await t.test('original cp1251 bytes, scripts/images/frames/CSS/refresh never loaded', async () => {
      const response = await read(urls[0]);
      assert.equal(response.status, 200); const chunks = [];
      try {
        while (true) { const chunk = await response.read(17); assert.ok(chunk.bytes.length <= 17); chunks.push(chunk.bytes); if (chunk.done) break; }
        assert.deepEqual(Buffer.concat(chunks), BODY);
      } finally { await response.cancel(); }
      assert.ok(!hits.some((url) => url.startsWith('/unwanted')));
    });
    await t.test('fresh context does not send previous cookies', async () => {
      const response = await read(urls[1]); await response.cancel();
      assert.ok(cookies.every((cookie) => cookie === null));
    });
    await t.test('302 remains at headers, no redirect target', async () => {
      const response = await read(urls[2]); assert.equal(response.status, 302); await response.cancel();
      assert.ok(!hits.includes('/redirect-target'));
    });
    await t.test('attachment/auth only inspect headers; never download/authorize', async () => {
      const attachment = await read(urls[3]); assert.match(attachment.headers['content-disposition'], /^attachment/); await attachment.cancel();
      await assert.rejects(() => read(urls[4]), /browser transport: authentication-required/);
    });
    await t.test('slow unbounded response: read five bytes and cancel without EOF/full download', async () => {
      const response = await read(urls[5]);
      try { const chunk = await response.read(5); assert.equal(chunk.bytes.length, 5); assert.equal(chunk.done, false); }
      finally { await response.cancel(); }
      assert.ok(streamedBytes > 0 && streamedBytes < 1024 * 1024, `producer sent ${streamedBytes}, not a complete stream`);
    });
    await t.test('abort after headers rejects read and cleanup still works', async () => {
      const abort = new AbortController(); const response = await read(urls[0], abort.signal); abort.abort();
      await assert.rejects(() => response.read(5), /browser transport:/); await response.cancel();
    });
    await t.test('TLS error fails closed, no certificate bypass', async () => {
      await assert.rejects(() => read(tlsUrl), /browser transport:/);
    });
    await t.test('missing headers time out, context closes without a retry', async () => {
      await assert.rejects(() => read(urls[6]), /browser transport: document-timeout/);
      assert.equal(hits.filter((url) => url === '/hang').length, 1);
    });
    await t.test('external source refused by offline host before navigation', () => {
      assert.throws(() => host.assertUrlAllowed('https://www.microbe.ru/'), /browser host:/);
      assert.throws(() => host.assertUrlAllowed('http://localhost:8000/'), /browser host:/);
    });
    await t.test('own browser exits normally; fixture server is not stopped by cleanup', async () => {
      assert.deepEqual(await transport.closeOwned(), { state: 'closed', ownedRemaining: 0 }); closed = true;
      assert.equal(host.info().childExited, true); assert.equal(host.info().forcedTermination, false);
      assert.equal(server.listening, true);
      console.log(JSON.stringify({ product: host.info().product, localRequests: hits.length,
        streamedProducerBytes: streamedBytes, externalProxyRequestsDenied: host.info().deniedProxyRequests,
        childExited: true, profileRetained: true }));
    });
  } finally {
    if (!closed) await transport.closeOwned();
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
});
