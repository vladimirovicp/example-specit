import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { lstatSync, mkdtempSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { createPipeCdp } from './cdp.mjs';
import { ensureDirectory, assertRuntime } from '../site/prepare.mjs';

export function trackProxyConnection(socket, sockets, onError) {
  sockets.add(socket);
  socket.on('error', () => { onError(); socket.destroy(); });
  socket.on('close', () => sockets.delete(socket));
}

// Этот host намеренно НЕ пригоден для старого сайта: только числовой 127.0.0.1.
// Не принимает произвольные browser args, существующий профиль или debugging endpoint.
export function createOfflineBrowserHost(options) {
  assert.ok(options && Object.keys(options).every((key) => ['executablePath', 'tempParent'].includes(key)), 'browser host: unknown options');
  const { executablePath, tempParent } = options;
  assert.ok(typeof executablePath === 'string' && isAbsolute(executablePath), 'browser host: absolute executablePath required');
  assert.ok(typeof tempParent === 'string' && isAbsolute(tempParent), 'browser host: absolute tempParent required');
  let cdp; let child; let proxy; let started = false; let closed = false; let childExited = false; let forcedTermination = false;
  let childDone; let profilePath = null; let product = null; let deniedProxyRequests = 0; let proxySocketErrors = 0;
  const sockets = new Set();
  function assertUrlAllowed(value) {
    let url;
    try { url = new URL(value); } catch { throw Error('browser host: invalid URL'); }
    assert.ok(['http:', 'https:'].includes(url.protocol) && url.hostname === '127.0.0.1' && url.port &&
      !url.username && !url.password && !url.hash && url.href === value && !/[\u0000-\u0020\\]/.test(value),
    'browser host: offline loopback URL required');
  }
  async function waitForExit(milliseconds) {
    if (childExited || !child) return true;
    let timer;
    try { return await Promise.race([childDone, new Promise((resolve) => { timer = setTimeout(() => resolve(false), milliseconds); })]); }
    finally { clearTimeout(timer); }
  }
  async function closeOwned() {
    if (closed) return { state: forcedTermination ? 'unverified' : 'closed', ownedRemaining: forcedTermination ? null : 0 };
    let failed = false;
    if (child && !childExited) {
      try { await cdp?.send('Browser.close'); } catch { /* Выход проверяется по событию собственного процесса. */ }
      if (!await waitForExit(5000)) {
        // Не taskkill по имени и не убийство чужих браузеров. Дочернее дерево при fallback не объявляется проверенным.
        forcedTermination = true;
        try { child.kill(); } catch { failed = true; }
        if (!await waitForExit(2000)) failed = true;
      }
    }
    cdp?.dispose();
    if (proxy) {
      for (const socket of sockets) socket.destroy();
      try { await new Promise((resolve, reject) => proxy.close((e) => e ? reject(e) : resolve())); } catch { failed = true; }
      proxy = null;
    }
    if (!failed && !forcedTermination) { closed = true; return { state: 'closed', ownedRemaining: 0 }; }
    return { state: 'unverified', ownedRemaining: child && !childExited ? 1 : null };
  }
  return {
    assertUrlAllowed,
    async start() {
      assertRuntime();
      assert.ok(!started && !closed, 'browser host: single-use host required'); started = true;
      try {
        const file = lstatSync(executablePath);
        assert.ok(file.isFile() && !file.isSymbolicLink(), 'browser host: installed executable required');
        const parent = ensureDirectory(tempParent, 'migration-browser-local');
        profilePath = mkdtempSync(join(parent, 'profile-'));
        // Прокси не делает исходящих соединений: только отказывает. Включён уже при запуске процесса.
        proxy = createServer((_request, response) => { deniedProxyRequests++; response.writeHead(403, { Connection: 'close' }); response.end(); });
        proxy.on('connect', (_request, socket) => { deniedProxyRequests++; socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); });
        proxy.on('connection', (socket) => trackProxyConnection(socket, sockets, () => { proxySocketErrors++; }));
        proxy.on('clientError', (_error, socket) => socket.destroy());
        await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolve); });
        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
          /^(?:SystemRoot|WINDIR|TEMP|TMP|LOCALAPPDATA|APPDATA|PROGRAMFILES(?:\(X86\))?|USERPROFILE|PATH)$/i.test(name)));
        child = spawn(executablePath, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profilePath}`,
          '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
          '--disable-sync', '--disable-extensions', '--disable-default-apps', '--disable-quic', '--disable-crash-reporter',
          `--proxy-server=http://127.0.0.1:${proxy.address().port}`, '--proxy-bypass-list=127.0.0.1',
          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'],
        { windowsHide: true, shell: false, env, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
        childDone = new Promise((resolve) => {
          child.once('close', () => { childExited = true; resolve(true); });
          child.once('error', () => { cdp?.dispose(); });
        });
        cdp = createPipeCdp({ input: child.stdio[3], output: child.stdio[4] });
        child.once('exit', () => cdp.dispose());
        const version = await cdp.send('Browser.getVersion');
        product = typeof version.product === 'string' ? version.product : null;
        return cdp;
      } catch {
        await closeOwned();
        throw Error('browser host: startup-failed');
      }
    },
    closeOwned,
    info: () => ({ product, profilePath, deniedProxyRequests, proxySocketErrors, childExited, forcedTermination }),
  };
}
