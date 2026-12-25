import assert from 'node:assert/strict';

// Приватный pipe собственного браузера, без TCP debugging endpoint/подключения к чужому профилю.
export function createPipeCdp({ input, output, timeoutMs = 5000, maxFrameBytes = 1024 * 1024 }) {
  assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs > 0, 'cdp: timeoutMs');
  assert.ok(Number.isSafeInteger(maxFrameBytes) && maxFrameBytes >= 256, 'cdp: maxFrameBytes');
  const pending = new Map(); const subscribers = new Set(); const closeSubscribers = new Set();
  let sequence = 0; let buffered = Buffer.alloc(0); let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    // Поздний EPIPE при штатном выходе не должен стать необработанной ошибкой stream.
    input.on('error', () => {}); output.on('error', () => {});
    input.off('error', dispose); output.off('error', dispose); output.off('end', dispose); output.off('close', dispose); output.off('data', data);
    for (const entry of pending.values()) entry.fail('closed');
    pending.clear(); buffered = Buffer.alloc(0);
    for (const listener of closeSubscribers) listener();
    subscribers.clear(); closeSubscribers.clear();
  }
  function data(chunk) {
    try {
      buffered = Buffer.concat([buffered, chunk]);
      let end;
      while ((end = buffered.indexOf(0)) !== -1) {
        if (end > maxFrameBytes) throw Error();
        const message = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffered.subarray(0, end)));
        buffered = buffered.subarray(end + 1);
        if (!message || typeof message !== 'object' || Array.isArray(message)) throw Error();
        if (Object.hasOwn(message, 'id')) {
          const entry = pending.get(message.id);
          if (entry) {
            if (message.error || !Object.hasOwn(message, 'result')) entry.fail('protocol-error');
            else entry.complete(message.result);
          }
        } else if (typeof message.method === 'string') {
          for (const listener of subscribers) listener(message);
        } else throw Error();
      }
      if (buffered.length > maxFrameBytes) throw Error();
    } catch { dispose(); }
  }
  input.on('error', dispose); output.on('error', dispose); output.on('end', dispose); output.on('close', dispose); output.on('data', data);
  return {
    async send(method, params = {}, sessionId, { signal } = {}) {
      if (disposed) throw Error('cdp: closed');
      if (signal?.aborted) throw Error('cdp: aborted');
      if (pending.size >= 64) throw Error('cdp: pending-limit');
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        let timer;
        function settle(callback, value) {
          clearTimeout(timer); signal?.removeEventListener('abort', abort); pending.delete(id); callback(value);
        }
        const abort = () => settle(reject, Error('cdp: aborted'));
        pending.set(id, { complete: (result) => settle(resolve, result), fail: (code) => settle(reject, Error(`cdp: ${code}`)) });
        timer = setTimeout(() => pending.get(id)?.fail('timeout'), timeoutMs);
        signal?.addEventListener('abort', abort, { once: true });
        try {
          input.write(Buffer.from(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0'),
            (error) => { if (error) pending.get(id)?.fail('write-failed'); });
        } catch { pending.get(id)?.fail('write-failed'); }
      });
    },
    subscribe(callback) { subscribers.add(callback); return () => subscribers.delete(callback); },
    onClose(callback) {
      if (disposed) { callback(); return () => {}; }
      closeSubscribers.add(callback); return () => closeSubscribers.delete(callback);
    },
    dispose,
  };
}
