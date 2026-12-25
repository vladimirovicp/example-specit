import assert from 'node:assert/strict';
import { join } from 'node:path';
import { prepareRegistry, PROJECT_ROOT } from './prepare.mjs';

// Пока не подключено к npm run dev: рабочий показ сохраняется до T017.
export async function startSiteDev({ projectRoot = PROJECT_ROOT, port = 5173 } = {}) {
  assert.ok(Number.isInteger(port) && port >= 0 && port <= 65535, 'dev: valid local port required');
  const prepared = await prepareRegistry({ projectRoot, mode: 'preview' });
  const { createServer } = await import('vite');
  const server = await createServer({ configFile: false, envDir: false, root: prepared.siteRoot, cacheDir: join(prepared.runDir, 'vite-cache'),
    appType: 'mpa', base: './', publicDir: false,
    server: { host: '127.0.0.1', port, strictPort: true, open: false, fs: { strict: true, allow: [prepared.siteRoot] } } });
  try { await server.listen(); } catch { await server.close(); throw Error('dev: own server could not start; other processes were not stopped'); }
  return { ...prepared, server, closeOwned: () => server.close() };
}

if (import.meta.main) {
  try {
    assert.equal(process.argv.length, 2, 'dev: no extra arguments');
    const running = await startSiteDev();
    const close = async () => { await running.closeOwned(); };
    process.once('SIGINT', close); process.once('SIGTERM', close);
    console.log('Локальный неполный preview подготовлен. Сервер: http://127.0.0.1:5173/');
  } catch { console.error('dev: отказ; проверьте проверенное содержание/свидетельства или занятость порта. Сеть источника не используется.'); process.exitCode = 1; }
}
