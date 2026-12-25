import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { PROJECT_ROOT, ensureDirectory } from '../../tools/site/prepare.mjs';
import { collectionScopeHash, validateCollection, runCollection, TRANSPORT_POLICY, TransportReadError } from '../../tools/migration/collect.mjs';
import { createCollectionStore } from '../../tools/migration/collection-store.mjs';

const ORIGIN = 'https://www.microbe.ru';
const REF = 'docs/content-migration/synthetic-approval.md';
const DAY = '2026-12-25T10:00:00.000Z';
const BODY = Buffer.from('synthetic HTML, not site content');

function fixture(count = 2) {
  const addresses = Array.from({ length: count }, (_, n) => ({ id: `address-${n}`,
    originalUrl: `${ORIGIN}/synthetic-${n}/`, observations: [{ evidenceRef: REF }], discoveredOnCaptureIds: [] }));
  const batch = { id: 'synthetic-only', approvalRef: REF, approvedAt: DAY,
    sourceOrigins: [ORIGIN], seedAddressIds: addresses.map((a) => a.id), allowedKinds: ['html'],
    maxRequests: count, maxBodyBytes: 1024, minIntervalMs: 3000, allowRedirects: false,
    state: 'approved', attemptIds: [], stopReason: null, reportPath: '.migration/batches/synthetic-only/report.json' };
  const sourcePolicy = { evidenceRef: REF, minIntervalMs: 0, allowedAddressIds: [...batch.seedAddressIds] };
  const input = { batch, addresses, sourcePolicy, readEvidence: () => Buffer.from('synthetic consent/source evidence') };
  return authorize(input);
}

function authorize(input) {
  input.authorization = { batchId: input.batch.id, approvalRef: input.batch.approvalRef,
    approvedAt: input.batch.approvedAt, scopeSha256: collectionScopeHash(input) };
  return input;
}

function harness(input, options = {}) {
  let ms = 0;
  let active = 0;
  const log = { starts: [], requests: [], budgets: [], saves: [], waits: [], cancels: 0, closes: 0, finishes: [], begins: 0 };
  const time = { monotonic: () => ms, timestamp: () => new Date(Date.parse(DAY) + ms).toISOString(),
    sleep: async (delay) => { log.waits.push(delay); ms += options.shortSleep ? 1 : delay; } };
  const transport = {
    async start(policy) { log.starts.push(policy); if (options.startError) throw Error('private transport diagnostic'); },
    async openDocument(request) {
      assert.equal(active, 0, 'only one active document');
      assert.equal(request.method, 'GET');
      assert.deepEqual(request.policy, TRANSPORT_POLICY);
      assert.ok(request.signal instanceof AbortSignal);
      log.requests.push({ ...request, at: ms });
      if (options.openError) throw Error('private TLS/transport diagnostic');
      active++;
      let offset = 0;
      const body = options.body ?? BODY;
      return {
        url: options.finalUrl ?? request.url, status: options.status ?? 200,
        headers: options.headers ?? { 'content-type': 'text/html; charset=cp1251' },
        async read(maxBytes) {
          log.budgets.push(maxBytes);
          if (options.accountedError) throw new TransportReadError('synthetic read failure', options.accountedError);
          if (options.abortOnRead) options.abortOnRead.abort();
          if (options.readError || (options.readErrorAfterChunk && offset > 0)) throw Error('private stream diagnostic');
          if (options.emptyChunk) return { bytes: Buffer.alloc(0), done: false };
          const end = options.overrun ? body.length : Math.min(body.length, offset + maxBytes, offset + 7);
          const bytes = body.subarray(offset, end);
          offset = end;
          return { bytes, done: offset === body.length && !options.neverDone };
        },
        async cancel() { active--; log.cancels++; if (options.cancelError) throw Error('private cancellation diagnostic'); },
      };
    },
    async closeOwned() {
      log.closes++;
      if (options.closeError) throw Error('private process diagnostic');
      return options.cleanup ?? { state: 'closed', ownedRemaining: 0 };
    },
  };
  const sink = {
    async begin() { log.begins++; if (options.existingBatch) throw Error('batch already reserved'); },
    async saveAttempt(attempt, bytes) {
      log.saves.push({ attempt: structuredClone(attempt), bytes: Buffer.from(bytes) });
      if (options.saveError) throw Error('private disk diagnostic');
    },
    async finish(report) { log.finishes.push(structuredClone(report)); if (options.finishError) throw Error('private disk diagnostic'); },
  };
  const run = () => runCollection(input, { transport, sink, time, signal: options.signal });
  return { log, run, transport, sink, time };
}

test('collection: synthetic exact GETs, serial bounded reads, immutable input, no automatic discovery', async () => {
  const input = fixture();
  const before = JSON.stringify(input);
  const { log, run } = harness(input);
  const report = await run();
  assert.equal(report.state, 'completed');
  assert.equal(report.stopReason, null);
  assert.equal(report.requests, 2);
  assert.equal(report.bodyBytes, BODY.length * 2);
  assert.deepEqual(report.attemptIds, ['synthetic-only-1', 'synthetic-only-2']);
  assert.equal(report.reportPath, input.batch.reportPath);
  assert.deepEqual(report.cleanup, { state: 'closed', ownedRemaining: 0 });
  assert.equal(report.reportSaved, true);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(log.requests.map((r) => r.url), input.addresses.map((a) => a.originalUrl));
  assert.ok(log.requests[1].at - log.requests[0].at >= 3000);
  assert.deepEqual(log.starts, [TRANSPORT_POLICY]);
  assert.equal(log.closes, 1);
  assert.equal(log.cancels, 2);
  assert.equal(log.saves.length, 2);
  assert.ok(log.saves.every((s) => s.attempt.complete && s.bytes.equals(BODY)));
  assert.ok(log.budgets.every((b) => b > 0 && b <= 1024));
});

for (const [label, change] of [
  ['нет batch', (i) => { i.batch = null; }],
  ['нет согласия', (i) => { delete i.authorization; }],
  ['approved — не согласие', (i) => { i.authorization = {}; }],
  ['не та порция', (i) => { i.authorization.batchId = 'other'; }],
  ['не то основание', (i) => { i.authorization.approvalRef = 'docs/other.md'; }],
  ['не та дата', (i) => { i.authorization.approvedAt = '2026-12-24'; }],
  ['изменённый лимит', (i) => { i.batch.maxBodyBytes++; }],
  ['изменённый адрес', (i) => { i.addresses[0].originalUrl += 'changed/'; }],
  ['неизвестное поле', (i) => { i.batch.ignoreTls = true; authorize(i); }],
  ['нулевой лимит', (i) => { i.batch.maxRequests = 0; authorize(i); }],
  ['дробный лимит', (i) => { i.batch.maxRequests = 1.5; authorize(i); }],
  ['нечисловой лимит', (i) => { i.batch.maxBodyBytes = Infinity; authorize(i); }],
  ['отрицательные байты', (i) => { i.batch.maxBodyBytes = -1; authorize(i); }],
  ['частота меньше защитного минимума', (i) => { i.batch.minIntervalMs = 2999; authorize(i); }],
  ['повторные seeds', (i) => { i.batch.seedAddressIds.push(i.batch.seedAddressIds[0]); authorize(i); }],
  ['пустые seeds', (i) => { i.batch.seedAddressIds = []; authorize(i); }],
  ['неизвестный seed', (i) => { i.batch.seedAddressIds = ['missing']; authorize(i); }],
  ['повтор ID адреса', (i) => { i.addresses.push(i.addresses[0]); authorize(i); }],
  ['повтор URL', (i) => { i.addresses[1].originalUrl = i.addresses[0].originalUrl; authorize(i); }],
  ['нет свидетельства ссылки', (i) => { i.addresses[0].observations = []; authorize(i); }],
  ['неразрешённый origin', (i) => { i.batch.sourceOrigins = ['https://other.invalid']; authorize(i); }],
  ['поддомен', (i) => { i.addresses[0].originalUrl = 'https://other.microbe.ru/'; authorize(i); }],
  ['HTTP', (i) => { i.addresses[0].originalUrl = 'http://www.microbe.ru/'; authorize(i); }],
  ['credentials', (i) => { i.addresses[0].originalUrl = 'https://name:password@www.microbe.ru/'; authorize(i); }],
  ['fragment', (i) => { i.addresses[0].originalUrl += '#part'; authorize(i); }],
  ['нормализуемый URL', (i) => { i.addresses[0].originalUrl = `${ORIGIN}/one/../two/`; authorize(i); }],
  ['не тот state', (i) => { i.batch.state = 'completed'; authorize(i); }],
  ['предыдущие попытки', (i) => { i.batch.attemptIds = ['old']; authorize(i); }],
  ['предыдущая остановка', (i) => { i.batch.stopReason = 'old'; authorize(i); }],
  ['редиректы пока не реализованы', (i) => { i.batch.allowRedirects = true; authorize(i); }],
  ['бинарный вид пока не реализован', (i) => { i.batch.allowedKinds = ['pdf']; authorize(i); }],
  ['несуществующая дата', (i) => { i.batch.approvedAt = '2026-02-30T00:00:00Z'; authorize(i); }],
  ['дата без зоны', (i) => { i.batch.approvedAt = '2026-12-25T10:00:00'; authorize(i); }],
  ['выход пути отчёта', (i) => { i.batch.reportPath = '.migration/../report.json'; authorize(i); }],
  ['отчёт другой порции', (i) => { i.batch.reportPath = '.migration/batches/other/report.json'; authorize(i); }],
  ['опасный файловый ID', (i) => { i.batch.id = 'CON'; authorize(i); }],
  ['нет политики источника', (i) => { i.sourcePolicy = null; authorize(i); }],
  ['политика не допускает seed', (i) => { i.sourcePolicy.allowedAddressIds = []; authorize(i); }],
  ['неизвестное поле политики', (i) => { i.sourcePolicy.allowAll = true; authorize(i); }],
  ['скрыто изменённая политика', (i) => { i.sourcePolicy.minIntervalMs = 8000; }],
  ['нет читаемого основания', (i) => { i.readEvidence = () => { throw Error('missing'); }; }],
]) test(`collection: ${label} → отказ до транспорта/записи`, async () => {
  const input = fixture();
  change(input);
  const { log, run } = harness(input);
  await assert.rejects(run, /collection:/);
  assert.equal(log.begins, 0);
  assert.equal(log.starts.length, 0);
  assert.equal(log.requests.length, 0);
});

test('collection: без адаптера/хранилища и с занятой порцией нет запуска', async () => {
  const input = fixture();
  const h = harness(input, { existingBatch: true });
  await assert.rejects(() => runCollection(input, {}), /collection:/);
  await assert.rejects(h.run, /reserved/);
  assert.equal(h.log.starts.length, 0);
});

for (const [label, options, reason] of [
  ['429', { status: 429 }, 'http-status'],
  ['503', { status: 503 }, 'http-status'],
  ['401', { status: 401 }, 'http-status'],
  ['403', { status: 403 }, 'http-status'],
  ['404', { status: 404 }, 'http-status'],
  ['206', { status: 206 }, 'http-status'],
  ['302', { status: 302, headers: { location: `${ORIGIN}/synthetic-1/` } }, 'http-status'],
  ['другая конечная цель', { finalUrl: `${ORIGIN}/synthetic-1/` }, 'unexpected-url'],
  ['нет типа', { headers: {} }, 'content-type'],
  ['PDF', { headers: { 'content-type': 'application/pdf' } }, 'content-type'],
  ['неизвестный MIME', { headers: { 'content-type': 'text/htmlX' } }, 'content-type'],
  ['attachment', { headers: { 'content-type': 'text/html', 'content-disposition': 'attachment; filename=x' } }, 'content-disposition'],
  ['известный большой размер', { headers: { 'content-type': 'text/html', 'content-length': '1025' } }, 'known-body-limit'],
  ['невалидный размер', { headers: { 'content-type': 'text/html', 'content-length': '-1' } }, 'content-length'],
  ['оборванный Content-Length', { headers: { 'content-type': 'text/html', 'content-length': '99' } }, 'body-length-mismatch'],
  ['неоднозначные заголовки', { headers: { 'content-type': 'text/html', 'Content-Type': 'application/pdf' } }, 'invalid-headers'],
  ['ошибка транспорта/TLS', { openError: true }, 'transport-error'],
  ['ошибка запуска', { startError: true }, 'transport-error'],
  ['ошибка stream', { readError: true }, 'transport-error'],
  ['пустой chunk без EOF', { emptyChunk: true }, 'invalid-stream'],
  ['неподтверждённый cleanup', { cleanup: { state: 'unverified', ownedRemaining: 1 } }, 'cleanup-unverified'],
  ['ошибка cleanup', { closeError: true }, 'cleanup-failed'],
  ['ошибка cancel', { cancelError: true }, 'cancel-failed'],
  ['ошибка сохранения', { saveError: true }, 'evidence-write-failed'],
  ['ошибка финального отчёта', { finishError: true }, 'report-write-failed'],
]) test(`collection: ${label} → stopped, без повторов/продолжения`, async () => {
  const { run, log } = harness(fixture(), options);
  const report = await run();
  assert.equal(report.state, 'stopped');
  assert.equal(report.stopReason, reason);
  assert.equal(log.closes, 1);
  assert.ok(log.requests.length <= (reason.startsWith('cleanup') || reason === 'report-write-failed' ? 2 : 1));
  assert.ok(!JSON.stringify(report).includes('private'));
  if (['http-status', 'unexpected-url', 'content-type', 'content-disposition', 'known-body-limit', 'content-length'].includes(reason)) {
    assert.equal(log.budgets.length, 0, 'headers rejected before body');
    assert.equal(report.bodyBytes, 0);
  }
});

test('collection: начатая неудачная попытка тоже входит в счётчик', async () => {
  const { run } = harness(fixture(), { openError: true });
  const report = await run();
  assert.equal(report.requests, 1);
  assert.equal(report.attemptIds.length, 1);
  assert.equal(report.attempts[0].complete, false);
});

test('collection: stream-ошибка после первого chunk сохраняет частичные байты и останавливает порцию', async () => {
  const { run, log } = harness(fixture(), { readErrorAfterChunk: true });
  const report = await run();
  assert.equal(report.stopReason, 'transport-error');
  assert.equal(report.requests, 1);
  assert.equal(report.bodyBytes, 7);
  assert.equal(log.saves[0].attempt.complete, false);
  assert.equal(log.saves[0].bytes.length, 7);
});

test('collection: полученные байты ошибки транспорта не теряются в счётчике/частичном свидетельстве', async () => {
  const { run, log } = harness(fixture(), { accountedError: { bytes: BODY.subarray(0, 7), uncertain: false } });
  const report = await run();
  assert.equal(report.stopReason, 'transport-error');
  assert.equal(report.bodyBytes, 7);
  assert.equal(report.bodyAccounting, 'exact');
  assert.equal(log.saves[0].bytes.length, 7);
  assert.equal(log.saves[0].attempt.complete, false);
});

test('collection: отменённый неподтверждённый IO.read явно помечает неизвестный объём, не ложный ноль', async () => {
  const { run, log } = harness(fixture(), { accountedError: { bytes: Buffer.alloc(0), uncertain: true } });
  const report = await run();
  assert.equal(report.bodyBytes, 0);
  assert.equal(report.bodyAccounting, 'uncertain');
  assert.equal(log.saves[0].attempt.bodyAccounting, 'uncertain');
  assert.equal(log.saves[0].attempt.complete, false);
});

test('collection: wire length сжатого ответа не считается decoded size', async () => {
  const { run } = harness(fixture(1), { headers: { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip', 'Content-Length': '8' } });
  const report = await run();
  assert.equal(report.state, 'completed');
  assert.equal(report.bodyBytes, BODY.length);
});

test('collection: некорректные монотонные часы останавливают до первого GET', async () => {
  const input = fixture(1); const h = harness(input);
  h.time.monotonic = () => NaN;
  const report = await runCollection(input, { transport: h.transport, sink: h.sink, time: h.time });
  assert.equal(report.stopReason, 'invalid-clock');
  assert.equal(h.log.requests.length, 0);
  assert.equal(h.log.closes, 1);
});

test('collection: изменение конфигурации после резервирования не расширяет зафиксированную область', async () => {
  const input = fixture(); const h = harness(input);
  const begin = h.sink.begin;
  h.sink.begin = async (report) => {
    await begin(report);
    input.addresses[0].originalUrl = 'https://other.invalid/';
    input.batch.maxRequests = 100;
  };
  const report = await h.run();
  assert.equal(report.state, 'completed');
  assert.equal(report.requests, 2);
  assert.equal(h.log.requests[0].url, `${ORIGIN}/synthetic-0/`);
});

test('collection: лимит запросов останавливает перед лишним seed', async () => {
  const input = fixture(3);
  input.batch.maxRequests = 1; authorize(input);
  const { run, log } = harness(input);
  const report = await run();
  assert.equal(report.stopReason, 'request-limit');
  assert.equal(report.requests, 1);
  assert.equal(log.requests.length, 1);
});

test('collection: stream никогда не получает бюджет больше остатка; частичное тело не полное', async () => {
  const input = fixture(); input.batch.maxBodyBytes = 10; authorize(input);
  const { run, log } = harness(input);
  const report = await run();
  assert.equal(report.stopReason, 'body-limit');
  assert.equal(report.bodyBytes, 10);
  assert.deepEqual(log.budgets, [10, 3]);
  assert.equal(log.saves[0].attempt.complete, false);
  assert.equal(log.saves[0].bytes.length, 10);
  assert.equal(log.requests.length, 1);
});

test('collection: точный EOF на границе лимита принимается, но следующий запрос не начинается', async () => {
  const input = fixture(); input.batch.maxBodyBytes = BODY.length; authorize(input);
  const { run, log } = harness(input);
  const report = await run();
  assert.equal(report.stopReason, 'body-limit');
  assert.equal(log.saves[0].attempt.complete, true);
  assert.equal(log.requests.length, 1);
});

test('collection: неподтверждённый EOF на границе не принимается', async () => {
  const input = fixture(1); input.batch.maxBodyBytes = BODY.length; authorize(input);
  const { run, log } = harness(input, { neverDone: true });
  const report = await run();
  assert.equal(report.stopReason, 'body-limit');
  assert.equal(log.saves[0].attempt.complete, false);
});

test('collection: нарушение бюджетного протокола не скрывает фактически прочитанные байты', async () => {
  const input = fixture(); input.batch.maxBodyBytes = 10; authorize(input);
  const { run, log } = harness(input, { overrun: true });
  const report = await run();
  assert.equal(report.stopReason, 'transport-budget-violation');
  assert.equal(report.bodyBytes, BODY.length);
  assert.equal(log.saves[0].attempt.complete, false);
});

test('collection: более строгая задержка источника приоритетна, часы проверяются после ожидания', async () => {
  const input = fixture(); input.sourcePolicy.minIntervalMs = 8000; authorize(input);
  const h = harness(input);
  assert.equal((await h.run()).state, 'completed');
  assert.deepEqual(h.log.waits, [8000]);
  const early = harness(input, { shortSleep: true });
  assert.equal((await early.run()).stopReason, 'interval-not-met');
  assert.equal(early.log.requests.length, 1);
});

test('collection: abort до запуска ничего не резервирует', async () => {
  const abort = new AbortController(); abort.abort();
  const { run, log } = harness(fixture(), { signal: abort.signal });
  await assert.rejects(run, /abort/i);
  assert.equal(log.begins, 0);
  assert.equal(log.starts.length, 0);
});

test('collection: abort в чтении сохраняет учёт байтов, не подтверждает полноту, закрывает своё', async () => {
  const abort = new AbortController();
  const { run, log } = harness(fixture(), { signal: abort.signal, abortOnRead: abort });
  const report = await run();
  assert.equal(report.stopReason, 'aborted');
  assert.equal(report.bodyBytes, 7);
  assert.equal(log.saves[0].attempt.complete, false);
  assert.equal(log.closes, 1);
});

test('collection: в отчёте нет cookies, auth, произвольных заголовков и тел', async () => {
  const { run } = harness(fixture(1), { headers: { 'content-type': 'text/html; charset=utf-8',
    'set-cookie': 'private-cookie', authorization: 'private-token', 'x-diagnostic': 'private-message' } });
  const report = await run();
  const serialized = JSON.stringify(report);
  assert.ok(!serialized.includes('private-'));
  assert.ok(!serialized.includes(BODY.toString()));
  assert.equal(report.attempts[0].declaredCharset, 'utf-8');
  assert.match(report.attempts[0].bodySha256, /^[0-9a-f]{64}$/);
});

test('collection: validation returns bound exact scope, not an approval inferred from registry', () => {
  const result = validateCollection(fixture());
  assert.equal(result.batch.id, 'synthetic-only');
  assert.equal(result.seeds.length, 2);
  assert.equal(result.minIntervalMs, 3000);
});

function storeFixture() {
  const projectRoot = mkdtempSync(join(ensureDirectory(PROJECT_ROOT, '.generated/test-fixtures'), 'collection-'));
  return { projectRoot, store: createCollectionStore({ projectRoot }) };
}

test('collection: CLI прямо и с произвольным batch отказывает до чтения/сети', () => {
  for (const args of [[], ['--batch', 'nonexistent.json']]) {
    const result = spawnSync(process.execPath, ['tools/migration/collect.mjs', ...args], { cwd: PROJECT_ROOT, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /отказ до сети/);
    assert.ok(!result.stderr.includes('ENOENT'));
  }
});

test('collection store: настоящие локальные файлы только под .migration, без Capture/reviewed', async () => {
  const { projectRoot, store } = storeFixture();
  const input = fixture(1);
  const h = harness(input);
  const report = await runCollection(input, { transport: h.transport, sink: store, time: h.time });
  assert.equal(report.state, 'completed');
  const stored = JSON.parse(readFileSync(join(projectRoot, input.batch.reportPath), 'utf8'));
  assert.deepEqual(stored, report);
  const attempt = readFileSync(join(projectRoot, '.migration/snapshots/synthetic-only-1/body.bin'));
  assert.deepEqual(attempt, BODY);
  const metadata = JSON.parse(readFileSync(join(projectRoot, '.migration/snapshots/synthetic-only-1/attempt.json'), 'utf8'));
  assert.equal(metadata.representation, 'http-decoded-bytes');
  assert.equal(metadata.attempt.complete, true);
  assert.equal(metadata.localEvidencePath, '.migration/snapshots/synthetic-only-1/body.bin');
  assert.ok(!JSON.stringify(stored).includes('reviewed'));
  assert.ok(!existsSync(join(projectRoot, 'src')));
  assert.ok(!existsSync(join(projectRoot, 'dist')));
});

test('collection store: повтор ID отказывает до запуска, все прежние файлы сохраняются', async () => {
  const { projectRoot, store } = storeFixture();
  const input = fixture(1); const h = harness(input);
  await runCollection(input, { transport: h.transport, sink: store, time: h.time });
  const before = readFileSync(join(projectRoot, input.batch.reportPath));
  const other = harness(input);
  await assert.rejects(() => runCollection(input, { transport: other.transport,
    sink: createCollectionStore({ projectRoot }), time: other.time }), /EEXIST/);
  assert.equal(other.log.starts.length, 0);
  assert.deepEqual(readFileSync(join(projectRoot, input.batch.reportPath)), before);
});

test('collection store: даже пустая существующая папка не присваивается сборщику', async () => {
  const { projectRoot, store } = storeFixture();
  const parent = ensureDirectory(projectRoot, '.migration/batches');
  mkdirSync(join(parent, 'synthetic-only'));
  const h = harness(fixture(1));
  await assert.rejects(() => runCollection(fixture(1), { transport: h.transport, sink: store, time: h.time }), /EEXIST/);
  assert.equal(h.log.starts.length, 0);
  assert.ok(!existsSync(join(parent, 'synthetic-only/reservation.json')));
});

test('collection store: junction .migration не меняет чужую папку', async () => {
  const { projectRoot, store } = storeFixture();
  const foreign = join(projectRoot, 'foreign'); mkdirSync(foreign);
  const marker = join(foreign, 'keep.txt'); writeFileSync(marker, 'unrelated local content', { flag: 'wx' });
  symlinkSync(foreign, join(projectRoot, '.migration'), 'junction');
  const h = harness(fixture(1));
  await assert.rejects(() => runCollection(fixture(1), { transport: h.transport, sink: store, time: h.time }), /symbolic link/);
  assert.equal(h.log.starts.length, 0);
  assert.equal(readFileSync(marker, 'utf8'), 'unrelated local content');
  assert.ok(!existsSync(join(foreign, 'batches')));
});

test('collection store: коллизия снимка не перезаписывает доказательства', async () => {
  const { projectRoot, store } = storeFixture();
  const parent = ensureDirectory(projectRoot, '.migration/snapshots/synthetic-only-1');
  writeFileSync(join(parent, 'body.bin'), 'old evidence', { flag: 'wx' });
  const h = harness(fixture(1));
  const report = await runCollection(fixture(1), { transport: h.transport, sink: store, time: h.time });
  assert.equal(report.stopReason, 'evidence-write-failed');
  assert.equal(readFileSync(join(parent, 'body.bin'), 'utf8'), 'old evidence');
});

test('collection store: частичное тело сохраняет отдельную явную пометку', async () => {
  const { projectRoot, store } = storeFixture();
  const input = fixture(1); input.batch.maxBodyBytes = 10; authorize(input);
  const h = harness(input);
  const report = await runCollection(input, { transport: h.transport, sink: store, time: h.time });
  assert.equal(report.stopReason, 'body-limit');
  const metadata = JSON.parse(readFileSync(join(projectRoot, '.migration/snapshots/synthetic-only-1/attempt.json'), 'utf8'));
  assert.equal(metadata.attempt.complete, false);
  assert.equal(metadata.attempt.storedBodyBytes, 10);
});
