import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserTransport } from '../../tools/migration/browser-transport.mjs';
import { TRANSPORT_POLICY, TransportReadError } from '../../tools/migration/collect.mjs';
import { createOfflineBrowserHost } from '../../tools/migration/browser-host.mjs';

const URL = 'http://127.0.0.1:8000/synthetic/';
const BODY = Buffer.from([60, 112, 62, 207, 240, 232, 226, 229, 242, 60, 47, 112, 62]);

function fixture(options = {}) {
  const calls = []; const listeners = new Set(); const closed = new Set(); let offset = 0;
  let contexts = 0; let session; let hostCloses = 0;
  const emit = (method, params, sessionId = session) => {
    for (const callback of listeners) callback({ method, params, ...(sessionId ? { sessionId } : {}) });
  };
  const paused = (extra = {}) => ({ requestId: 'request', networkId: 'network', frameId: 'frame', resourceType: 'Document',
    request: { url: URL, method: 'GET', headers: { Cookie: 'private-cookie', Authorization: 'private-token' } }, ...extra });
  const cdp = {
    subscribe(callback) { listeners.add(callback); return () => listeners.delete(callback); },
    onClose(callback) { closed.add(callback); return () => closed.delete(callback); },
    async send(method, params = {}, sessionId) {
      calls.push({ method, params, sessionId });
      if (options.setupError && method === 'Fetch.enable') throw Error('private setup diagnostic');
      if (method === 'Target.createBrowserContext') return { browserContextId: `context-${++contexts}` };
      if (method === 'Target.createTarget') return { targetId: `target-${contexts}` };
      if (method === 'Target.attachToTarget') { session = `session-${contexts}`; return { sessionId: session }; }
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'frame' } } };
      if (method === 'Page.navigate') {
        if (options.noPause) return {};
        queueMicrotask(() => emit('Fetch.requestPaused', paused(options.request)));
        return { frameId: 'frame' };
      }
      if (method === 'Fetch.continueRequest') {
        if (options.extraRequest) queueMicrotask(() => emit('Fetch.requestPaused', paused({ requestId: 'unwanted', resourceType: 'Image' })));
        if (options.auth) queueMicrotask(() => emit('Fetch.authRequired', { requestId: 'request' }));
        else if (options.loadingFailed) queueMicrotask(() => emit('Network.loadingFailed', { requestId: 'network', type: 'Document', errorText: 'private TLS diagnostic' }));
        else queueMicrotask(() => emit('Fetch.requestPaused', paused({ responseStatusCode: options.status ?? 200,
          responseHeaders: options.headers ?? [{ name: 'Content-Type', value: 'text/html; charset=cp1251' }, { name: 'Set-Cookie', value: 'private-cookie' }] })));
      }
      if (method === 'Fetch.takeResponseBodyAsStream') return { stream: 'own-stream' };
      if (method === 'IO.read') {
        if (options.readError) throw Error('private read diagnostic');
        const end = options.overrun ? BODY.length : Math.min(BODY.length, offset + params.size);
        const bytes = BODY.subarray(offset, end); offset = end;
        return { data: options.nonAscii ? '\u041f' : options.badBase64 ? 'not base64!' : bytes.toString('base64'),
          base64Encoded: !options.nonAscii, eof: offset === BODY.length };
      }
      if (method === 'Target.closeTarget') return { success: true };
      if (options.cleanupError && method === 'Target.disposeBrowserContext') throw Error('private cleanup diagnostic');
      return {};
    },
  };
  const host = { assertUrlAllowed(url) { assert.equal(url, URL, 'loopback fixture only'); },
    ...(options.requestGate ? { beforeDocumentRequest(request) { calls.push({method:'Host.beforeDocumentRequest',params:request}); if(options.gateError)throw Error('private gate refusal'); } } : {}),
    async start() { if (options.startError) throw Error('private start diagnostic'); return cdp; },
    async closeOwned() { hostCloses++; return { state: 'closed', ownedRemaining: 0 }; } };
  const transport = createBrowserTransport({ host, allowedUrls: [URL], requestTimeoutMs: 50 });
  const request = (extra = {}) => transport.openDocument({ url: URL, method: 'GET', policy: TRANSPORT_POLICY,
    signal: new AbortController().signal, ...extra });
  return { transport, request, calls, emit, get hostCloses() { return hostCloses; }, get listeners() { return listeners.size; } };
}

test('browser transport: защита включается до navigate; byte-exact cp1251, bounded IO, ленивое чтение', async () => {
  const f = fixture();
  await f.transport.start(TRANSPORT_POLICY);
  try {
    const response = await f.request();
    assert.equal(response.status, 200);
    assert.deepEqual(response.headers, { 'content-type': 'text/html; charset=cp1251' });
    const methods = f.calls.map((c) => c.method);
    for (const method of ['Fetch.enable', 'Emulation.setScriptExecutionDisabled', 'Network.setCacheDisabled', 'Network.setBypassServiceWorker', 'Browser.setDownloadBehavior']) {
      assert.ok(methods.indexOf(method) < methods.indexOf('Page.navigate'), method);
    }
    assert.ok(!methods.includes('Fetch.takeResponseBodyAsStream'), 'headers before body');
    const chunks = [];
    while (true) { const result = await response.read(3); chunks.push(result.bytes); if (result.done) break; }
    assert.deepEqual(Buffer.concat(chunks), BODY);
    assert.ok(f.calls.filter((c) => c.method === 'IO.read').every((c) => c.params.size === 3));
    const continuation = f.calls.find((c) => c.method === 'Fetch.continueRequest');
    assert.ok(!JSON.stringify(continuation).includes('private-'));
    assert.ok(!methods.includes('Fetch.getResponseBody'));
    await response.cancel();
    assert.equal(f.listeners, 0);
  } finally { assert.deepEqual(await f.transport.closeOwned(), { state: 'closed', ownedRemaining: 0 }); }
});

test('browser transport: второй запрос не допускается, контексты между документами разные', async () => {
  const f = fixture(); await f.transport.start(TRANSPORT_POLICY);
  try {
    const first = await f.request();
    await assert.rejects(f.request, /browser transport:/);
    await first.cancel();
    const second = await f.request(); await second.cancel();
    assert.equal(f.calls.filter((c) => c.method === 'Target.createBrowserContext').length, 2);
  } finally { await f.transport.closeOwned(); }
});

for (const [label, options] of [
  ['нет события / deadline', { noPause: true }], ['POST', { request: { request: { url: URL, method: 'POST' } } }],
  ['другой URL', { request: { request: { url: URL + 'other/', method: 'GET' } } }],
  ['другой frame', { request: { frameId: 'other-frame' } }], ['auth', { auth: true }],
  ['TLS/transport loadingFailed', { loadingFailed: true }], ['ошибка настройки', { setupError: true }],
  ['дублированный MIME', { headers: [{ name: 'Content-Type', value: 'text/html' }, { name: 'content-type', value: 'application/pdf' }] }],
]) test(`browser transport: ${label} → остановка и очистка своего контекста`, async () => {
  const f = fixture(options); await f.transport.start(TRANSPORT_POLICY);
  try {
    await assert.rejects(f.request, (e) => /browser transport:/.test(e.message) && !e.message.includes('private'));
    assert.ok(f.calls.some((c) => c.method === 'Target.disposeBrowserContext'));
    assert.equal(f.listeners, 0);
  } finally { await f.transport.closeOwned(); }
});

test('browser transport: подресурс блокируется; редирект остаётся на заголовках и не продолжается', async () => {
  const f = fixture({ extraRequest: true, status: 302 }); await f.transport.start(TRANSPORT_POLICY);
  try {
    const response = await f.request();
    assert.equal(response.status, 302);
    await response.cancel();
    assert.equal(f.calls.filter((c) => c.method === 'Fetch.continueRequest').length, 1);
    assert.ok(f.calls.some((c) => c.method === 'Fetch.failRequest' && c.params.requestId === 'unwanted'));
    assert.ok(!f.calls.some((c) => c.method === 'IO.read'));
  } finally { await f.transport.closeOwned(); }
});

for (const options of [{ readError: true }, { nonAscii: true }, { badBase64: true }, { overrun: true }]) {
  test(`browser transport: неверный/неоднозначный stream ${JSON.stringify(options)} не принимается`, async () => {
    const f = fixture(options); await f.transport.start(TRANSPORT_POLICY);
    try {
      const response = await f.request();
      await assert.rejects(() => response.read(1), (error) => {
        assert.ok(error instanceof TransportReadError);
        if (options.overrun) { assert.equal(error.bytes.length, BODY.length); assert.equal(error.uncertain, false); }
        if (options.readError || options.nonAscii || options.badBase64) assert.equal(error.uncertain, true);
        return /browser transport:/.test(error.message);
      });
      await response.cancel();
    }
    finally { await f.transport.closeOwned(); }
  });
}

test('browser transport: abort после headers прерывает read и не мешает cleanup', async () => {
  const f = fixture(); const abort = new AbortController(); await f.transport.start(TRANSPORT_POLICY);
  try {
    const response = await f.request({ signal: abort.signal }); abort.abort();
    await assert.rejects(() => response.read(3), /browser transport:/);
    await response.cancel();
  } finally { await f.transport.closeOwned(); }
});

test('browser transport: ослабленная политика/неразрешённый адрес отклоняются до host.start', async () => {
  const f = fixture();
  await assert.rejects(() => f.transport.start({ ...TRANSPORT_POLICY, tls: 'ignore' }), /browser transport:/);
  assert.equal(f.calls.length, 0);
  assert.throws(() => createBrowserTransport({ host: { assertUrlAllowed() { throw Error('disallowed'); } }, allowedUrls: ['https://www.microbe.ru/'] }), /disallowed/);
});

test('browser transport: частичный запуск/ошибка cleanup не превращаются в ложный closed', { timeout: 1000 }, async () => {
  const f = fixture({ startError: true });
  await assert.rejects(() => f.transport.start(TRANSPORT_POLICY), /browser transport:/);
  await f.transport.closeOwned(); assert.equal(f.hostCloses, 1);
  const other = fixture({ cleanupError: true }); await other.transport.start(TRANSPORT_POLICY);
  const response = await other.request(); await assert.rejects(() => response.cancel(), /browser transport:/);
  assert.equal((await other.transport.closeOwned()).state, 'unverified');
  const pendingClose = fixture({ noPause: true }); await pendingClose.transport.start(TRANSPORT_POLICY);
  const pending = pendingClose.request();
  const rejected = assert.rejects(pending, /browser transport:/);
  for (let n = 0; n < 30; n++) await Promise.resolve();
  await pendingClose.transport.closeOwned();
  await rejected;
});

test('browser host: неизвестные browser flags/профили/endpoint не принимаются', () => {
  for (const key of ['args', 'userDataDir', 'debuggingEndpoint', 'ignoreCertificateErrors']) {
    assert.throws(() => createOfflineBrowserHost({ executablePath: process.execPath, tempParent: process.cwd(), [key]: true }), /browser host:/);
  }
});

test('browser host: внешний URL/credentials/нормализация запрещены до запуска процесса', async () => {
  const host = createOfflineBrowserHost({ executablePath: process.execPath, tempParent: process.cwd() });
  for (const url of ['https://www.microbe.ru/', 'http://localhost:8000/', 'http://127.0.0.1:8000/a/../b',
    'file:///test', 'http://name:password@127.0.0.1:8000/', 'http://127.0.0.1:8000/#fragment']) {
    assert.throws(() => host.assertUrlAllowed(url), /browser host:/);
  }
  assert.equal(host.info().profilePath, null);
  assert.equal(host.info().product, null);
  assert.deepEqual(await host.closeOwned(), { state: 'closed', ownedRemaining: 0 });
});

test('browser transport: нечитаемый stream budget отвергается до IO.read', async () => {
  const f = fixture(); await f.transport.start(TRANSPORT_POLICY);
  try {
    const response = await f.request();
    for (const budget of [0, -1, 1.5, 65537, Infinity]) await assert.rejects(() => response.read(budget), /browser transport:/);
    assert.ok(!f.calls.some((c) => c.method === 'IO.read'));
    await response.cancel();
  } finally { await f.transport.closeOwned(); }
});

test('browser transport: optional host gate runs only for the checked document before continue',async()=>{
 const f=fixture({requestGate:true,extraRequest:true});await f.transport.start(TRANSPORT_POLICY);
 try{const response=await f.request();await response.cancel();const names=f.calls.map(c=>c.method);
  assert.equal(names.filter(n=>n==='Host.beforeDocumentRequest').length,1);
  assert.ok(names.indexOf('Host.beforeDocumentRequest')<names.indexOf('Fetch.continueRequest'));
  assert.deepEqual(f.calls.find(c=>c.method==='Host.beforeDocumentRequest').params,{url:URL,method:'GET'});
 }finally{await f.transport.closeOwned();}
});

test('browser transport: denied host gate or wrong URL never continues the source request',async()=>{
 for(const options of [{requestGate:true,gateError:true},{requestGate:true,request:{request:{url:URL+'other/',method:'GET'}}}]){
  const f=fixture(options);await f.transport.start(TRANSPORT_POLICY);
  try{await assert.rejects(f.request,/browser transport:/);assert.ok(!f.calls.some(c=>c.method==='Fetch.continueRequest'));}
  finally{await f.transport.closeOwned();}
 }
});
