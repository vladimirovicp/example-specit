import test from 'node:test';
import assert from 'node:assert/strict';
import { createInertParser } from '../../tools/migration/inert-parser.mjs';

function fixture(options = {}) {
  const calls = []; let listener; let starts = 0; let closes = 0;
  const cdp = { subscribe(fn) { listener = fn; return () => { listener = null; }; },
    async send(method, params = {}, sessionId) {
      calls.push({ method, params, sessionId });
      if (options.setupError && method === 'Fetch.enable') throw Error('private upstream diagnostic');
      if (method === 'Target.createBrowserContext') return { browserContextId: 'own-context' };
      if (method === 'Target.createTarget') return { targetId: 'own-target' };
      if (method === 'Target.attachToTarget') return { sessionId: 'own-session' };
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'own-frame' } } };
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
      if (method === 'Runtime.evaluate') {
        if (options.resource) listener({ method: 'Fetch.requestPaused', sessionId: 'own-session', params: { requestId: 'untrusted-resource' } });
        if (options.exception) return { exceptionDetails: { text: 'private upstream diagnostic' } };
        return { result: { value: { title: 'Synthetic', lang: 'ru', root: { type: 'text', value: 'Synthetic' }, references: [], issues: [], activeBodyNodes: options.activeBody ? 1 : 0 } } };
      }
      if (method === 'Target.closeTarget') return { success: true };
      return {};
    } };
  const host = { async start() { starts++; return cdp; }, async closeOwned() { closes++; return { state: 'closed', ownedRemaining: 0 }; } };
  return { parser: createInertParser({ host }), calls, get starts() { return starts; }, get closes() { return closes; } };
}

test('inert parser: only about:blank, block resources/scripts before trusted isolated evaluation', async () => {
  const f = fixture({ resource: true });
  try {
    const raw = '<main><script>untrusted()</script></main>';
    await f.parser.parse(raw, 'main');
    const names = f.calls.map((c) => c.method);
    for (const name of ['Fetch.enable', 'Network.setBlockedURLs', 'Emulation.setScriptExecutionDisabled']) {
      assert.ok(names.indexOf(name) < names.indexOf('Runtime.evaluate'));
    }
    assert.equal(f.calls.find((c) => c.method === 'Target.createTarget').params.url, 'about:blank');
    assert.ok(!names.includes('Page.navigate') && !names.includes('Fetch.continueRequest'));
    assert.ok(names.includes('Fetch.failRequest'));
    const evaluation = f.calls.find((c) => c.method === 'Runtime.evaluate').params;
    assert.equal(evaluation.contextId, 7);
    assert.equal(evaluation.returnByValue, true);
    assert.equal(evaluation.allowUnsafeEvalBlockedByCSP, false);
    assert.ok(evaluation.expression.endsWith(`(${JSON.stringify({ html: raw, selector: 'main' })})`));
  } finally { assert.deepEqual(await f.parser.closeOwned(), { state: 'closed', ownedRemaining: 0 }); }
});

for (const options of [{ setupError: true }, { exception: true }, { activeBody: true }]) test(`inert parser: ${JSON.stringify(options)} → fixed error and own context disposed`, async () => {
  const f = fixture(options);
  try {
    await assert.rejects(() => f.parser.parse('<main>synthetic</main>', 'main'), (e) => /inert parser:/.test(e.message) && !e.message.includes('private'));
    assert.ok(f.calls.some((c) => c.method === 'Target.disposeBrowserContext'));
  } finally { await f.parser.closeOwned(); }
});

test('inert parser: invalid/oversized input rejected before browser start; host never used as fetch', async () => {
  const f = fixture();
  for (const [html, selector] of [[null, 'main'], ['x'.repeat(250001), 'main'], ['<main>x</main>', '']]) {
    await assert.rejects(() => f.parser.parse(html, selector), /inert parser:/);
  }
  assert.equal(f.starts, 0); await f.parser.closeOwned();
});
