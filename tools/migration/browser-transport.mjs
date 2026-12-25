import assert from 'node:assert/strict';
import { TRANSPORT_POLICY, TransportReadError } from './collect.mjs';

const error = (code) => Error(`browser transport: ${code}`);
const HEADER_NAMES = new Set(['content-type', 'content-length', 'content-encoding', 'content-disposition']);
function exactPolicy(policy) {
  assert.deepEqual(policy, TRANSPORT_POLICY, 'browser transport: policy cannot be weakened');
}
function responseHeaders(entries) {
  if (!Array.isArray(entries)) throw error('invalid-headers');
  const result = {};
  for (const header of entries) {
    if (typeof header.name !== 'string' || typeof header.value !== 'string') throw error('invalid-headers');
    const name = header.name.toLowerCase();
    if (!HEADER_NAMES.has(name)) continue;
    if (Object.hasOwn(result, name)) throw error('duplicate-header');
    result[name] = header.value;
  }
  return result;
}

// host определяет ДО запуска внешнюю сетевую границу и владеет только своими процессами.
// Обычный host остаётся loopback-only; article-host обслуживает отдельное принятое одноразовое исключение.
// Общий live-CLI не подключён.
export function createBrowserTransport({ host, allowedUrls, requestTimeoutMs = 15000 }) {
  assert.ok(Array.isArray(allowedUrls) && allowedUrls.length && new Set(allowedUrls).size === allowedUrls.length, 'browser transport: exact allowlist required');
  assert.ok(Number.isSafeInteger(requestTimeoutMs) && requestTimeoutMs > 0 && requestTimeoutMs <= 60000, 'browser transport: requestTimeoutMs');
  const urls = new Set(allowedUrls);
  for (const url of urls) host.assertUrlAllowed(url);
  let cdp; let started = false; let closed = false; let current = null;
  const remaining = new Set();

  async function disposeDocument(doc) {
    if (doc.disposed) return;
    if (doc.cleanupPromise) return doc.cleanupPromise;
    doc.cleanupPromise = cleanDocument(doc);
    try { await doc.cleanupPromise; } finally { doc.cleanupPromise = null; }
  }
  async function cleanDocument(doc) {
    doc.closing = true;
    doc.rejectHeaders(error('document-closed'));
    doc.controller.abort();
    clearTimeout(doc.timer); doc.parentSignal?.removeEventListener('abort', doc.parentAbort);
    doc.unsubscribe?.(); doc.unsubscribeClose?.();
    let failed = false;
    if (doc.stream) {
      try { await cdp.send('IO.close', { handle: doc.stream }, doc.sessionId); doc.stream = null; } catch { failed = true; }
    }
    if (doc.targetId) {
      try {
        const result = await cdp.send('Target.closeTarget', { targetId: doc.targetId });
        if (result.success !== true) throw error('target-not-closed');
        doc.targetId = null;
      } catch { failed = true; }
    }
    if (doc.contextId) {
      try { await cdp.send('Target.disposeBrowserContext', { browserContextId: doc.contextId }); doc.contextId = null; } catch { failed = true; }
    }
    if (current === doc) current = null;
    if (!failed) { doc.disposed = true; remaining.delete(doc); }
    if (failed) throw error('document-cleanup-failed');
  }
  return {
    async start(policy) {
      exactPolicy(policy);
      if (started || closed) throw error('single-use-host');
      started = true;
      try { cdp = await host.start(); } catch { throw error('host-start-failed'); }
    },
    async openDocument({ url, method, policy, signal }) {
      exactPolicy(policy);
      if (!cdp || closed || current || !urls.has(url) || method !== 'GET' || !(signal instanceof AbortSignal) || signal.aborted) throw error('document-not-authorized');
      host.assertUrlAllowed(url);
      let resolveHeaders; let rejectHeaders;
      const ready = new Promise((resolve, reject) => { resolveHeaders = resolve; rejectHeaders = reject; });
      // Сразу присоединяем rejection-handler: ошибка setup может произойти до await ready.
      ready.catch(() => {});
      const doc = { url, contextId: null, targetId: null, sessionId: null, frameId: null, fetchId: null, networkId: null,
        stream: null, sent: false, headersReady: false, failure: null, closing: false, disposed: false, reading: false,
        controller: new AbortController(), parentSignal: signal };
      current = doc; remaining.add(doc);
      doc.rejectHeaders = rejectHeaders;
      function fail(code) {
        if (doc.closing || doc.failure) return;
        doc.failure = error(code); doc.controller.abort(); rejectHeaders(doc.failure);
      }
      function check() { if (doc.failure) throw doc.failure; if (doc.closing || doc.disposed) throw error('document-closed'); }
      const send = (name, params = {}) => {
        check();
        return cdp.send(name, params, doc.sessionId, { signal: doc.controller.signal });
      };
      doc.parentAbort = () => fail('aborted');
      signal.addEventListener('abort', doc.parentAbort, { once: true });
      doc.timer = setTimeout(() => fail('document-timeout'), requestTimeoutMs);
      try {
        const context = await send('Target.createBrowserContext', { disposeOnDetach: true });
        doc.contextId = context.browserContextId;
        if (!doc.contextId) throw error('context-required');
        await send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId: doc.contextId });
        const target = await send('Target.createTarget', { url: 'about:blank', browserContextId: doc.contextId });
        doc.targetId = target.targetId;
        if (!doc.targetId) throw error('target-required');
        const attached = await send('Target.attachToTarget', { targetId: doc.targetId, flatten: true });
        doc.sessionId = attached.sessionId;
        if (!doc.sessionId) throw error('session-required');
        await send('Page.enable');
        const tree = await send('Page.getFrameTree'); doc.frameId = tree.frameTree?.frame?.id;
        if (!doc.frameId) throw error('main-frame-required');
        await send('Network.enable');
        await send('Network.setCacheDisabled', { cacheDisabled: true });
        await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Emulation.setScriptExecutionDisabled', { value: true });
        async function onEvent(message) {
          if (doc.closing) return;
          if (message.method === 'Target.detachedFromTarget' && message.params?.sessionId === doc.sessionId) { fail('target-detached'); return; }
          if (message.sessionId !== doc.sessionId) return;
          const p = message.params;
          if (message.method === 'Network.loadingFailed' && p.requestId === doc.networkId) { fail('network-failed'); return; }
          if (message.method === 'Fetch.authRequired') {
            await send('Fetch.continueWithAuth', { requestId: p.requestId, authChallengeResponse: { response: 'CancelAuth' } });
            fail('authentication-required'); return;
          }
          if (message.method !== 'Fetch.requestPaused') return;
          const top = p.frameId === doc.frameId && p.resourceType === 'Document';
          if (p.responseStatusCode === undefined && !p.responseErrorReason) {
            if (!top || p.request?.url !== url || p.request?.method !== 'GET' || doc.sent) {
              await send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' });
              if (!doc.sent || top) fail('unexpected-request');
              return;
            }
             doc.sent = true; doc.fetchId = p.requestId; doc.networkId = p.networkId;
             host.beforeDocumentRequest?.({url,method:'GET'});
             check();
             await send('Fetch.continueRequest', { requestId: p.requestId, headers: [{ name: 'Accept', value: 'text/html' }, { name: 'Cache-Control', value: 'no-cache' }] });
            return;
          }
          if (!top || p.requestId !== doc.fetchId || p.request?.url !== url || doc.headersReady) {
            await send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }); fail('unexpected-response'); return;
          }
          if (p.responseErrorReason) { fail('response-failed'); return; }
          const headers = responseHeaders(p.responseHeaders);
          doc.headersReady = true;
          resolveHeaders({ url, status: p.responseStatusCode, headers });
        }
        doc.unsubscribe = cdp.subscribe((message) => { onEvent(message).catch(() => fail('protocol-event-failed')); });
        doc.unsubscribeClose = cdp.onClose(() => fail('channel-closed'));
        await send('Fetch.enable', { handleAuthRequests: true, patterns: [{ urlPattern: '*', requestStage: 'Request' }, { urlPattern: '*', requestStage: 'Response' }] });
        check();
        // navigate может ждать ответа; ожидание заголовков ведётся независимо, без unhandled rejection.
        send('Page.navigate', { url }).then((result) => { if (result.errorText && !doc.closing) fail('navigation-failed'); }, () => fail('navigation-failed'));
        const metadata = await ready;
        check();
        return { ...metadata,
          async read(maxBytes) {
            check();
            if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > 65536 || doc.reading) throw error('invalid-read-budget');
            doc.reading = true;
            let ioIssued = false; let consumed;
            try {
              if (!doc.stream) {
                const result = await send('Fetch.takeResponseBodyAsStream', { requestId: doc.fetchId });
                doc.stream = result.stream;
                if (!doc.stream) throw error('stream-required');
              }
              ioIssued = true;
              const result = await send('IO.read', { handle: doc.stream, size: maxBytes });
              if (typeof result.data !== 'string' || typeof result.eof !== 'boolean') throw error('invalid-stream');
              let bytes;
              if (result.base64Encoded === true) {
                bytes = Buffer.from(result.data, 'base64');
                if (bytes.toString('base64') !== result.data) throw error('invalid-base64');
              } else {
                // Не восстанавливаем cp1251 из уже преобразованной Unicode-строки.
                if (/[^\x00-\x7f]/.test(result.data)) throw error('ambiguous-byte-representation');
                bytes = Buffer.from(result.data, 'ascii');
              }
              consumed = bytes;
              check();
              if (bytes.length > maxBytes) throw error('stream-budget-violation');
              return { bytes, done: result.eof };
            } catch (e) {
              const reason = doc.failure ?? (e.message.startsWith('browser transport:') ? e : error('stream-failed'));
              throw new TransportReadError(reason.message, { bytes: consumed ?? Buffer.alloc(0), uncertain: ioIssued && !consumed });
            }
            finally { doc.reading = false; }
          },
          cancel: () => disposeDocument(doc),
        };
      } catch (e) {
        const reason = doc.failure ?? (e.message.startsWith('browser transport:') ? e : error('setup-failed'));
        try { await disposeDocument(doc); } catch { /* closeOwned повторит только очистку собственных ресурсов. */ }
        throw reason;
      }
    },
    async closeOwned() {
      closed = true;
      let failed = false;
      for (const doc of remaining) { try { await disposeDocument(doc); } catch { failed = true; } }
      let cleanup;
      try { cleanup = await host.closeOwned(); } catch { failed = true; }
      if (!failed && cleanup?.state === 'closed' && cleanup.ownedRemaining === 0) return { state: 'closed', ownedRemaining: 0 };
      return { state: 'unverified', ownedRemaining: remaining.size || null };
    },
  };
}
