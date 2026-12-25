import assert from 'node:assert/strict';

// Эта функция выполняется только как наш фиксированный код в отдельном about:blank world.
// HTML передаётся строковым аргументом, не исполняется и никогда не вставляется в активный DOM.
function snapshotDom({ html, selector }) {
  const parser = new DOMParser();
  const documentSource = parser.parseFromString(html, 'text/html');
  const issues = [];
  const issue = (code) => { if (!issues.some((entry) => entry.code === code)) issues.push({ code, state: 'open' }); };
  const entityTokens = new Set(html.match(/&(?:#[xX][0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);/g) ?? []);
  if (entityTokens.size > 1000) throw Error('entity-limit');
  for (const token of entityTokens) {
    const value = parser.parseFromString(`<p>${token}</p>`, 'text/html').body.textContent;
    if (value === token) issue('unresolved-entity');
    if (value.includes('\ufffd') || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(value)) issue('invalid-entity');
  }
  if (documentSource.querySelector('base')) issue('base-element-review-required');
  if ([...documentSource.querySelectorAll('meta[http-equiv]')].some((node) => node.getAttribute('http-equiv').toLowerCase() === 'refresh')) issue('refresh-omitted');
  let matches;
  try { matches = documentSource.querySelectorAll(selector); } catch { matches = []; issue('invalid-content-selector'); }
  if (matches.length !== 1) issue('content-selection-not-unique');
  let count = 0; let textLength = 0;
  function nodeData(node, depth = 0) {
    if (++count > 10000 || depth > 80) throw Error('tree-limit');
    if (node.nodeType === 3) {
      textLength += node.data.length;
      if (textLength > 1000000) throw Error('text-limit');
      return { type: 'text', value: node.data };
    }
    if (node.nodeType !== 1) return null;
    const children = node.localName === 'template' ? node.content.childNodes : node.childNodes;
    return { type: 'element', tag: node.localName.toLowerCase(),
      attrs: [...node.attributes].map((attr) => ({ name: attr.name, value: attr.value })),
      children: [...children].map((child) => nodeData(child, depth + 1)).filter(Boolean) };
  }
  const references = [];
  for (const node of documentSource.querySelectorAll('[href],[src],[data],[poster],[srcset],[background],[action],[formaction]')) {
    for (const name of ['href', 'src', 'data', 'poster', 'srcset', 'background', 'action', 'formaction']) {
      if (node.hasAttribute(name)) {
        if (references.length >= 10000) throw Error('reference-limit');
        references.push({ kind: `${node.localName}:${name}`, value: node.getAttribute(name) });
      }
    }
  }
  return { title: documentSource.title, lang: documentSource.documentElement.getAttribute('lang') ?? null,
    root: matches.length === 1 ? nodeData(matches[0]) : null, references, issues,
    activeBodyNodes: document.body?.childNodes.length ?? 0 };
}

export function createInertParser({ host }) {
  let cdp; let initializing; let closed = false; let active = null;
  const contexts = new Set();
  async function cleanup(doc) {
    if (doc.cleanupPromise) return doc.cleanupPromise;
    doc.cleanupPromise = (async () => {
      let failed = false;
      if (doc.targetId) {
        try { const result = await cdp.send('Target.closeTarget', { targetId: doc.targetId }); if (!result.success) throw Error(); doc.targetId = null; } catch { failed = true; }
      }
      if (doc.contextId) {
        try { await cdp.send('Target.disposeBrowserContext', { browserContextId: doc.contextId }); doc.contextId = null; } catch { failed = true; }
      }
      doc.unsubscribe?.();
      if (!failed) contexts.delete(doc);
      if (failed) throw Error('inert parser: cleanup-failed');
    })();
    try { await doc.cleanupPromise; } finally { doc.cleanupPromise = null; }
  }
  return {
    async parse(html, selector) {
      assert.ok(typeof html === 'string' && html.length <= 250000, 'inert parser: HTML input limit');
      assert.ok(typeof selector === 'string' && selector.length > 0 && selector.length <= 512, 'inert parser: content selector');
      assert.ok(!closed && !active, 'inert parser: closed or busy');
      const doc = { contextId: null, targetId: null, sessionId: null }; active = doc;
      const send = (method, params = {}) => {
        if (closed) throw Error('inert parser: closed');
        return cdp.send(method, params, doc.sessionId);
      };
      try {
        if (!initializing) initializing = host.start();
        cdp = await initializing;
        contexts.add(doc);
        const context = await send('Target.createBrowserContext', { disposeOnDetach: true }); doc.contextId = context.browserContextId;
        if (!doc.contextId) throw Error();
        await send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId: doc.contextId });
        const target = await send('Target.createTarget', { url: 'about:blank', browserContextId: doc.contextId }); doc.targetId = target.targetId;
        if (!doc.targetId) throw Error();
        const attached = await send('Target.attachToTarget', { targetId: doc.targetId, flatten: true }); doc.sessionId = attached.sessionId;
        if (!doc.sessionId) throw Error();
        await send('Page.enable'); await send('Network.enable');
        await send('Network.setCacheDisabled', { cacheDisabled: true });
        await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Network.setBlockedURLs', { urls: ['*'] });
        await send('Emulation.setScriptExecutionDisabled', { value: true });
        const blocking = [];
        doc.unsubscribe = cdp.subscribe((message) => {
          if (message.sessionId !== doc.sessionId) return;
          if (message.method === 'Fetch.requestPaused') {
            const pending = send('Fetch.failRequest', { requestId: message.params.requestId, errorReason: 'BlockedByClient' });
            pending.catch(() => {}); blocking.push(pending);
          } else if (message.method === 'Fetch.authRequired') {
            const pending = send('Fetch.continueWithAuth', { requestId: message.params.requestId, authChallengeResponse: { response: 'CancelAuth' } });
            pending.catch(() => {}); blocking.push(pending);
          }
        });
        await send('Fetch.enable', { handleAuthRequests: true, patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
        const tree = await send('Page.getFrameTree');
        if (!tree.frameTree?.frame?.id) throw Error();
        const world = await send('Page.createIsolatedWorld', { frameId: tree.frameTree.frame.id, worldName: 'migration-inert-parser' });
        if (!Number.isInteger(world.executionContextId)) throw Error();
        const evaluated = await send('Runtime.evaluate', { expression: `(${snapshotDom.toString()})(${JSON.stringify({ html, selector })})`,
          contextId: world.executionContextId, returnByValue: true, timeout: 2000, allowUnsafeEvalBlockedByCSP: false });
        await Promise.all(blocking);
        if (evaluated.exceptionDetails || !evaluated.result?.value || typeof evaluated.result.value !== 'object' || evaluated.result.value.activeBodyNodes !== 0) throw Error();
        return evaluated.result.value;
      } catch { throw Error('inert parser: parse-failed'); }
      finally {
        active = null;
        if (contexts.has(doc)) {
          try { await cleanup(doc); } catch { closed = true; throw Error('inert parser: cleanup-failed'); }
        }
      }
    },
    async closeOwned() {
      closed = true; let failed = false;
      for (const doc of contexts) { try { await cleanup(doc); } catch { failed = true; } }
      let result;
      try { result = await host.closeOwned(); } catch { failed = true; }
      return !failed && result?.state === 'closed' && result.ownedRemaining === 0 ? { state: 'closed', ownedRemaining: 0 } : { state: 'unverified', ownedRemaining: contexts.size || null };
    },
  };
}
