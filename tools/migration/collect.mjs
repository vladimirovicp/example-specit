import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// Ядро T013. Адаптер проверяется только на loopback; команды сбора с источника пока НЕТ.
// Адаптер обязан обеспечить политику до любого обращения, включая запуск браузера.
export const TRANSPORT_POLICY = Object.freeze({ method: 'GET', tls: 'verify', credentials: 'omit',
  redirects: 'manual', subresources: 'block', pageScripts: 'disabled', profile: 'new-isolated-owned' });
const BATCH_FIELDS = ['id', 'approvalRef', 'approvedAt', 'sourceOrigins', 'seedAddressIds', 'allowedKinds',
  'maxRequests', 'maxBodyBytes', 'minIntervalMs', 'allowRedirects', 'state', 'attemptIds', 'stopReason', 'reportPath'];
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const ORIGIN = 'https://www.microbe.ru';

function object(value, label) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), `collection: ${label}`);
}
function fields(value, expected, label) {
  object(value, label);
  assert.deepEqual(Object.keys(value).sort(), [...expected].sort(), `collection: ${label} fields`);
}
function positive(value, label, floor = 1) {
  assert.ok(Number.isSafeInteger(value) && value >= floor, `collection: ${label}`);
}
function strings(value, label) {
  assert.ok(Array.isArray(value) && value.every((v) => typeof v === 'string' && v.trim() === v && v.length) &&
    new Set(value).size === value.length, `collection: ${label}`);
}
function timestamp(value) {
  assert.ok(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value),
    'collection: approvedAt with timezone required');
  const day = new Date(value.slice(0, 10) + 'T00:00:00Z');
  assert.ok(Number.isFinite(Date.parse(value)) && Number.isFinite(day.valueOf()) && day.toISOString().slice(0, 10) === value.slice(0, 10),
    'collection: approvedAt calendar date');
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

// Отпечаток связывает отдельное подтверждение с областью. Сам по себе не доказывает согласия человека.
export function collectionScopeHash({ batch, addresses, sourcePolicy }) {
  return createHash('sha256').update(JSON.stringify(canonical({ batch, addresses, sourcePolicy }))).digest('hex');
}

export function validateCollection(input) {
  object(input, 'input');
  const { batch, addresses, sourcePolicy, authorization, readEvidence } = input;
  fields(batch, BATCH_FIELDS, 'Batch');
  assert.ok(typeof batch.id === 'string' && ID.test(batch.id) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(batch.id), 'collection: Batch.id');
  timestamp(batch.approvedAt);
  assert.equal(batch.state, 'approved', 'collection: approved unused batch required');
  assert.deepEqual(batch.attemptIds, [], 'collection: batch already attempted');
  assert.equal(batch.stopReason, null, 'collection: batch already stopped');
  assert.deepEqual(batch.sourceOrigins, [ORIGIN], 'collection: sourceOrigins expansion requires a separate decision');
  assert.deepEqual(batch.allowedKinds, ['html'], 'collection: only HTML supported in this offline foundation');
  assert.equal(batch.allowRedirects, false, 'collection: redirect support not implemented; default deny');
  positive(batch.maxRequests, 'maxRequests'); positive(batch.maxBodyBytes, 'maxBodyBytes');
  positive(batch.minIntervalMs, 'minIntervalMs', 3000);
  assert.equal(batch.reportPath, `.migration/batches/${batch.id}/report.json`, 'collection: reportPath');
  strings(batch.seedAddressIds, 'seedAddressIds');
  assert.ok(batch.seedAddressIds.length, 'collection: nonempty seedAddressIds required');
  assert.ok(Array.isArray(addresses), 'collection: addresses');
  const map = new Map();
  const urls = new Set();
  for (const address of addresses) {
    object(address, 'Address');
    assert.ok(typeof address.id === 'string' && address.id.length && !map.has(address.id), 'collection: duplicate/invalid Address.id');
    assert.ok(typeof address.originalUrl === 'string' && !urls.has(address.originalUrl), 'collection: duplicate/invalid Address.originalUrl');
    map.set(address.id, address); urls.add(address.originalUrl);
  }
  fields(sourcePolicy, ['evidenceRef', 'minIntervalMs', 'allowedAddressIds'], 'sourcePolicy');
  positive(sourcePolicy.minIntervalMs, 'sourcePolicy.minIntervalMs', 0);
  strings(sourcePolicy.allowedAddressIds, 'sourcePolicy.allowedAddressIds');
  fields(authorization, ['batchId', 'approvalRef', 'approvedAt', 'scopeSha256'], 'separate authorization');
  assert.equal(authorization.batchId, batch.id, 'collection: authorization.batchId');
  assert.equal(authorization.approvalRef, batch.approvalRef, 'collection: authorization.approvalRef');
  assert.equal(authorization.approvedAt, batch.approvedAt, 'collection: authorization.approvedAt');
  assert.equal(authorization.scopeSha256, collectionScopeHash(input), 'collection: authorization scope changed');
  assert.equal(typeof readEvidence, 'function', 'collection: readEvidence required');
  function evidence(ref) {
    assert.ok(typeof ref === 'string' && /^(?:docs|specs|\.migration)\//.test(ref) &&
      ref.split('/').every((part) => /^[\w.-]+$/.test(part) && !['.', '..'].includes(part) && !part.endsWith('.') &&
        !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)), 'collection: local evidence path');
    let bytes;
    try { bytes = readEvidence(ref); } catch { assert.fail('collection: unavailable evidence'); }
    assert.ok(bytes instanceof Uint8Array && bytes.length, 'collection: readable nonempty evidence required');
  }
  evidence(batch.approvalRef); evidence(sourcePolicy.evidenceRef);
  const seeds = batch.seedAddressIds.map((id) => {
    const address = map.get(id);
    assert.ok(address, 'collection: unknown seed');
    assert.ok(sourcePolicy.allowedAddressIds.includes(id), 'collection: seed disallowed by source policy');
    let url;
    try { url = new URL(address.originalUrl); } catch { assert.fail('collection: invalid seed URL'); }
    assert.ok(url.origin === ORIGIN && !url.username && !url.password && !url.hash &&
      url.href === address.originalUrl && !/[\u0000-\u0020\\]/.test(address.originalUrl), 'collection: exact credential-free HTTPS seed required');
    assert.ok(Array.isArray(address.observations) && address.observations.length, 'collection: source observation required; do not guess routes');
    for (const observation of address.observations) evidence(observation.evidenceRef);
    return { addressId: id, url: address.originalUrl };
  });
  return structuredClone({ batch, seeds, minIntervalMs: Math.max(batch.minIntervalMs, sourcePolicy.minIntervalMs),
    scopeSha256: authorization.scopeSha256 });
}

class Stop extends Error {
  constructor(code) { super(code); this.code = code; }
}

// Порт обязан не терять уже полученные байты при ошибке/отмене чтения.
// При неподтверждённом IO.read точный объём неизвестен и не выдаётся за ноль.
export class TransportReadError extends Error {
  constructor(message, { bytes = Buffer.alloc(0), uncertain = false } = {}) {
    super(message);
    assert.ok(bytes instanceof Uint8Array && typeof uncertain === 'boolean', 'collection: invalid read error accounting');
    this.bytes = bytes;
    this.uncertain = uncertain;
  }
}
function stop(code) { throw new Stop(code); }
function headersFor(response, url, remaining) {
  if (response.url !== url) stop('unexpected-url');
  if (response.status !== 200) stop('http-status');
  if (!response.headers || typeof response.headers !== 'object' || Array.isArray(response.headers)) stop('invalid-headers');
  const headers = new Map();
  for (const [name, value] of Object.entries(response.headers)) {
    const key = name.toLowerCase();
    if (typeof value !== 'string' || headers.has(key)) stop('invalid-headers');
    headers.set(key, value);
  }
  const type = headers.get('content-type') ?? '';
  if (!/^text\/html(?:\s*;[^\r\n]*)?$/i.test(type)) stop('content-type');
  if (headers.has('content-disposition') && !/^inline(?:\s*;[^\r\n]*)?$/i.test(headers.get('content-disposition'))) stop('content-disposition');
  const length = headers.get('content-length');
  if (length !== undefined && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) stop('content-length');
  // Консервативный отказ и для большого wire length. Сжатый length не выдаётся за decoded size.
  if (length !== undefined && Number(length) > remaining) stop('known-body-limit');
  const charset = type.match(/;\s*charset\s*=\s*(?:"([\w-]+)"|([\w-]+))\s*(?:;|$)/i);
  return { contentType: 'text/html', declaredCharset: (charset?.[1] ?? charset?.[2])?.toLowerCase() ?? null,
    expectedBytes: length !== undefined && (!headers.has('content-encoding') || headers.get('content-encoding').toLowerCase() === 'identity') ? Number(length) : null };
}

const DEFAULT_TIME = { monotonic: () => performance.now(), timestamp: () => new Date().toISOString(),
  sleep: (delay, signal) => sleep(delay, undefined, { signal }) };

// transport/sink — обязательные внутренние порты; тесты передают только синтетические реализации.
// sink.begin обязан атомарно резервировать ID и отказывать на повторе ДО transport.start.
export async function runCollection(input, { transport, sink, time = DEFAULT_TIME, signal = new AbortController().signal } = {}) {
  const scope = validateCollection(input);
  for (const name of ['start', 'openDocument', 'closeOwned']) assert.equal(typeof transport?.[name], 'function', `collection: transport.${name} required`);
  for (const name of ['begin', 'saveAttempt', 'finish']) assert.equal(typeof sink?.[name], 'function', `collection: sink.${name} required`);
  for (const name of ['monotonic', 'timestamp', 'sleep']) assert.equal(typeof time?.[name], 'function', `collection: time.${name} required`);
  assert.ok(signal instanceof AbortSignal, 'collection: AbortSignal required');
  signal.throwIfAborted();
  const { batch, seeds } = scope;
  const report = { id: batch.id, approvalRef: batch.approvalRef, approvedAt: batch.approvedAt, scopeSha256: scope.scopeSha256,
    state: 'running', startedAt: time.timestamp(), finishedAt: null, stopReason: null, reportPath: batch.reportPath,
    requests: 0, bodyBytes: 0, bodyAccounting: 'exact', attemptIds: [], attempts: [], cleanup: { state: 'unverified', ownedRemaining: null }, reportSaved: false };
  await sink.begin(structuredClone(report));
  let lastStart = null;
  let failure = null;
  function interrupted() { if (signal.aborted) stop('aborted'); }
  function monotonic() {
    const value = time.monotonic();
    if (!Number.isFinite(value) || value < 0 || (lastStart !== null && value < lastStart)) stop('invalid-clock');
    return value;
  }
  try {
    interrupted();
    await transport.start(TRANSPORT_POLICY);
    for (const seed of seeds) {
      interrupted();
      if (report.requests >= batch.maxRequests) stop('request-limit');
      if (report.bodyBytes >= batch.maxBodyBytes) stop('body-limit');
      if (lastStart !== null) {
        const delay = scope.minIntervalMs - (monotonic() - lastStart);
        if (delay > 0) await time.sleep(delay, signal);
        interrupted();
        if (monotonic() - lastStart < scope.minIntervalMs) stop('interval-not-met');
      }
      lastStart = monotonic();
      const attempt = { id: `${batch.id}-${report.requests + 1}`, addressId: seed.addressId, requestedUrl: seed.url,
        startedAt: time.timestamp(), startedAfterMs: lastStart, httpStatus: null, contentType: null, declaredCharset: null,
        bodyBytes: 0, bodyAccounting: 'exact', storedBodyBytes: 0, bodySha256: null, complete: false, stopReason: null };
      report.requests++; report.attemptIds.push(attempt.id); report.attempts.push(attempt);
      let response;
      const chunks = [];
      try {
        response = await transport.openDocument({ url: seed.url, method: 'GET', policy: TRANSPORT_POLICY, signal });
        interrupted();
        if (!response || typeof response.read !== 'function' || typeof response.cancel !== 'function') stop('invalid-response');
        attempt.httpStatus = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599 ? response.status : null;
        const headers = headersFor(response, seed.url, batch.maxBodyBytes - report.bodyBytes);
        attempt.contentType = headers.contentType; attempt.declaredCharset = headers.declaredCharset;
        while (true) {
          interrupted();
          const budget = Math.min(65536, batch.maxBodyBytes - report.bodyBytes);
          if (budget <= 0) stop('body-limit');
          const chunk = await response.read(budget, signal);
          if (!chunk || !(chunk.bytes instanceof Uint8Array) || typeof chunk.done !== 'boolean') stop('invalid-stream');
          report.bodyBytes += chunk.bytes.byteLength; attempt.bodyBytes += chunk.bytes.byteLength;
          // Нарушение адаптера видно в фактическом счётчике; копирование/хранение всё равно ограничено бюджетом.
          chunks.push(Buffer.from(chunk.bytes.subarray(0, budget)));
          interrupted();
          if (chunk.bytes.byteLength > budget) stop('transport-budget-violation');
          if (chunk.done) {
            if (headers.expectedBytes !== null && attempt.bodyBytes !== headers.expectedBytes) stop('body-length-mismatch');
            attempt.complete = true;
            break;
          }
          if (!chunk.bytes.byteLength) stop('invalid-stream');
        }
      } catch (error) {
        if (error instanceof TransportReadError) {
          const budget = Math.max(0, batch.maxBodyBytes - report.bodyBytes);
          report.bodyBytes += error.bytes.byteLength; attempt.bodyBytes += error.bytes.byteLength;
          chunks.push(Buffer.from(error.bytes.subarray(0, budget)));
          if (error.uncertain) { report.bodyAccounting = 'uncertain'; attempt.bodyAccounting = 'uncertain'; }
        }
        failure = error instanceof Stop ? error.code : signal.aborted ? 'aborted' : 'transport-error';
        attempt.stopReason = failure;
      } finally {
        if (response && typeof response.cancel === 'function') {
          try { await response.cancel(); } catch {
            failure ??= 'cancel-failed'; attempt.stopReason ??= 'cancel-failed';
          }
        }
        const bytes = Buffer.concat(chunks);
        attempt.storedBodyBytes = bytes.length;
        attempt.bodySha256 = createHash('sha256').update(bytes).digest('hex');
        try { await sink.saveAttempt(structuredClone(attempt), bytes); } catch {
          failure ??= 'evidence-write-failed'; attempt.stopReason ??= 'evidence-write-failed';
        }
      }
      if (failure) break;
    }
    interrupted();
  } catch (error) {
    failure ??= error instanceof Stop ? error.code : signal.aborted ? 'aborted' : 'transport-error';
  } finally {
    try {
      const cleanup = await transport.closeOwned();
      if (cleanup?.state === 'closed' && cleanup.ownedRemaining === 0) report.cleanup = { state: 'closed', ownedRemaining: 0 };
      else {
        report.cleanup = { state: cleanup?.state === 'failed' ? 'failed' : 'unverified',
          ownedRemaining: Number.isSafeInteger(cleanup?.ownedRemaining) && cleanup.ownedRemaining >= 0 ? cleanup.ownedRemaining : null };
        failure ??= 'cleanup-unverified';
      }
    } catch { report.cleanup = { state: 'failed', ownedRemaining: null }; failure ??= 'cleanup-failed'; }
  }
  report.state = failure ? 'stopped' : 'completed';
  report.stopReason = failure;
  report.finishedAt = time.timestamp();
  report.reportSaved = true;
  try { await sink.finish(structuredClone(report)); } catch {
    report.state = 'stopped'; report.stopReason = 'report-write-failed'; report.reportSaved = false;
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.error('collection: отказ до сети — T013 не завершена; запуск на источнике и CLI ещё не подключены.');
  process.exitCode = 1;
}
