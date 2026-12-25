import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { trackProxyConnection } from '../../tools/migration/browser-host.mjs';

test('offline proxy: a reset of an owned denied socket is handled locally, not an uncaught error', () => {
  const socket = new EventEmitter(); const sockets = new Set(); let destroyed = 0, errors = 0;
  socket.destroy = () => { destroyed++; socket.emit('close'); };
  trackProxyConnection(socket, sockets, () => { errors++; });
  assert.ok(sockets.has(socket));
  assert.doesNotThrow(() => socket.emit('error', Object.assign(new Error('synthetic reset'), { code: 'ECONNRESET' })));
  assert.equal(destroyed, 1); assert.equal(errors, 1); assert.equal(sockets.size, 0);
});
