import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createPipeCdp } from '../../tools/migration/cdp.mjs';

function fixture(options = {}) {
  const input = new PassThrough(); const output = new PassThrough(); const calls = [];
  input.on('data', (bytes) => calls.push(JSON.parse(bytes.subarray(0, -1).toString('utf8'))));
  const cdp = createPipeCdp({ input, output, timeoutMs: 100, ...options });
  const answer = (value) => output.write(Buffer.from(JSON.stringify(value) + '\0'));
  return { cdp, input, output, calls, answer };
}

test('cdp pipe: сообщения разделяются NUL, ответы коррелируются и допускают дробление UTF-8', async () => {
  const { cdp, calls, output, answer } = fixture();
  try {
    const first = cdp.send('Synthetic.one', { value: 'test' }, 'own-session');
    const second = cdp.send('Synthetic.two');
    assert.equal(calls[0].sessionId, 'own-session');
    answer({ id: calls[1].id, result: { n: 2 } });
    const bytes = Buffer.from(JSON.stringify({ id: calls[0].id, result: { text: '\u041f\u0440\u0438\u0432\u0435\u0442' } }) + '\0');
    for (const byte of bytes) output.write(Buffer.from([byte]));
    assert.deepEqual(await first, { text: '\u041f\u0440\u0438\u0432\u0435\u0442' });
    assert.deepEqual(await second, { n: 2 });
  } finally { cdp.dispose(); }
});

test('cdp pipe: событие не считается ответом, подписка снимается', () => {
  const { cdp, answer } = fixture(); const events = [];
  const unsubscribe = cdp.subscribe((event) => events.push(event));
  answer({ method: 'Synthetic.event', sessionId: 'own', params: {} });
  unsubscribe(); answer({ method: 'Synthetic.event', params: {} });
  assert.equal(events.length, 1);
  cdp.dispose();
});

for (const mode of ['timeout', 'abort', 'close', 'invalid-json', 'oversize', 'protocol-error']) {
  test(`cdp pipe: ${mode} отклоняет ожидание без утечки диагностик`, async () => {
    const { cdp, output, calls, answer } = fixture({ timeoutMs: 20, maxFrameBytes: 512 });
    const abort = new AbortController();
    const pending = cdp.send('Synthetic.pending', {}, undefined, { signal: abort.signal });
    const rejected = assert.rejects(pending, (error) => /^cdp:/.test(error.message) && !error.message.includes('private'));
    if (mode === 'abort') abort.abort();
    if (mode === 'close') output.end();
    if (mode === 'invalid-json') output.write(Buffer.from('not JSON\0'));
    if (mode === 'oversize') output.write(Buffer.alloc(513, 65));
    if (mode === 'protocol-error') answer({ id: calls[0].id, error: { message: 'private upstream diagnostic' } });
    await rejected;
    cdp.dispose();
  });
}

test('cdp pipe: abort до send не пишет команду, dispose отклоняет все ожидания', async () => {
  const { cdp, calls } = fixture(); const abort = new AbortController(); abort.abort();
  await assert.rejects(() => cdp.send('Synthetic.never', {}, undefined, { signal: abort.signal }), /cdp:/);
  assert.equal(calls.length, 0);
  const pending = cdp.send('Synthetic.pending');
  const rejected = assert.rejects(pending, /cdp:/);
  cdp.dispose(); await rejected;
  await assert.rejects(() => cdp.send('Synthetic.after-close'), /cdp:/);
});
