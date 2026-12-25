import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PROJECT_ROOT, ensureDirectory, assertRuntime } from '../site/prepare.mjs';
import { safeRelativePath, readBoundedFile } from './files.mjs';
export { projectContent } from './import-content.mjs';
import { projectContent } from './import-content.mjs';

const MAX_EVIDENCE_BYTES = 8 * 1024 * 1024;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
class Problem extends Error { constructor(code) { super(`import: ${code}`); this.code = code; } }
const fail = (code) => { throw new Problem(code); };
const charset = (value) => /^(?:utf-?8)$/i.test(value ?? '') ? 'utf-8' : /^(?:cp1251|windows-1251|win-1251)$/i.test(value ?? '') ? 'windows-1251' : null;

export function decodeSnapshot(bytes, capture) {
  assert.ok(bytes instanceof Uint8Array, 'import: bytes required');
  if (!['http-decoded-bytes', 'browser-decoded-utf8', 'redacted'].includes(capture.representation)) fail('unsupported-representation');
  const notes = [];
  const transformed = capture.representation === 'browser-decoded-utf8';
  if (transformed) notes.push('not-original-source-bytes');
  if (capture.representation === 'redacted') notes.push('redacted-manual-review');
  const bom = bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191;
  const ascii = Buffer.from(bytes).toString('latin1');
  const declarations = [...ascii.matchAll(/<meta\b[^>]*\bcharset\s*=\s*["']?\s*([\w-]+)/gi)].map((m) => m[1]);
  if (!transformed && declarations.some((value) => !charset(value))) fail('unsupported-charset');
  const declared = capture.declaredCharset === null ? null : charset(capture.declaredCharset);
  if (!transformed && capture.declaredCharset !== null && !declared) fail('unsupported-charset');
  const encoding = transformed ? 'utf-8' : declared ?? (bom ? 'utf-8' : null);
  if (!encoding) fail('charset-required');
  if (!transformed && ((bom && encoding !== 'utf-8') || declarations.some((value) => charset(value) !== encoding))) fail('charset-conflict');
  let html;
  try { html = new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { fail('decode-failed'); }
  if (html.includes('\ufffd')) fail('replacement-character');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(html)) fail('control-character');
  return { html, encoding, notes };
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.test(value)) return false;
  const day = new Date(value.slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(day.valueOf()) && day.toISOString().slice(0, 10) === value.slice(0, 10) && Number.isFinite(Date.parse(value));
}
function evidencePath(path) {
  try { safeRelativePath(path); } catch { fail('unsafe-evidence-path'); }
  if (!path.startsWith('.migration/snapshots/')) fail('unsafe-evidence-path');
}

export async function importBatch({ registry, batchId, selections = {}, readEvidence, parseHtml }) {
  assert.ok(registry && Array.isArray(registry.batches) && registry.batches.some((batch) => batch.id === batchId), 'import: unknown batch');
  assert.ok(Array.isArray(registry.captures) && Array.isArray(registry.addresses) && registry.snapshot?.sourceOrigins?.length, 'import: registry collections');
  assert.ok(selections && typeof selections === 'object' && !Array.isArray(selections), 'import: selections');
  assert.ok(typeof readEvidence === 'function' && typeof parseHtml === 'function', 'import: offline ports required');
  const selected = registry.captures.filter((capture) => capture.batchId === batchId);
  const ids = new Set();
  for (const capture of registry.captures) {
    assert.ok(typeof capture.id === 'string' && ID.test(capture.id) && !ids.has(capture.id), 'import: duplicate/invalid Capture.id'); ids.add(capture.id);
  }
  for (const [id, selector] of Object.entries(selections)) {
    assert.ok(selected.some((capture) => capture.id === id), 'import: selection outside batch');
    assert.ok(typeof selector === 'string' && selector.length > 0 && selector.length <= 512, 'import: content selector');
  }
  // Фиксируем вход до первого await; импорт не меняет реестр и не повышает статусы.
  const captures = structuredClone(selected); const selectors = structuredClone(selections);
  const addresses = new Map(registry.addresses.map((address) => [address.id, address.originalUrl]));
  const origins = new Set(registry.snapshot.sourceOrigins);
  const result = { batchId, claim: 'incomplete', candidates: [], issues: [], summary: null };
  const issue = (code, captureId = null, occurrences = 1) => result.issues.push({ code, captureId, state: 'open', occurrences });
  if (!captures.length) issue('batch-evidence-not-imported');
  for (const capture of captures) {
    try {
      evidencePath(capture.localEvidencePath);
      if (!validDate(capture.retrievedAt)) fail('invalid-retrieved-at');
      if (capture.requestedUrl !== addresses.get(capture.addressId)) fail('source-address-mismatch');
      for (const value of [capture.requestedUrl, capture.finalUrl]) {
        let url;
        try { url = new URL(value); } catch { fail('invalid-source-url'); }
        if (!origins.has(url.origin) || url.username || url.password) fail('source-origin-not-approved');
      }
      if (capture.httpStatus !== 200 || capture.transportState !== 'received' || capture.decodeState === 'failed') fail('unsuccessful-capture');
      if (capture.contentType.toLowerCase().split(';')[0].trim() !== 'text/html') fail('unsupported-content-type');
      if (!selectors[capture.id]) fail('content-selection-required');
      let bytes;
      try { bytes = readEvidence(capture.localEvidencePath, MAX_EVIDENCE_BYTES); } catch { fail('evidence-unavailable'); }
      if (!(bytes instanceof Uint8Array) || bytes.length > MAX_EVIDENCE_BYTES) fail('evidence-limit');
      if (bytes.length !== capture.evidenceSize) fail('evidence-size-mismatch');
      if (createHash('sha256').update(bytes).digest('hex') !== capture.evidenceSha256) fail('evidence-hash-mismatch');
      const decoded = decodeSnapshot(bytes, capture);
      let parsed;
      try { parsed = await parseHtml(decoded.html, selectors[capture.id]); } catch { fail('inert-parser-failed'); }
      if (!parsed?.root) {
        const code = parsed?.issues?.[0]?.code;
        fail(typeof code === 'string' && /^[a-z][a-z0-9-]*$/.test(code) ? code : 'content-selection-failed');
      }
      let projected;
      try { projected = projectContent(parsed, capture.finalUrl); } catch { fail('content-projection-failed'); }
      const problems = [...projected.issues];
      if (typeof parsed.title !== 'string' || !parsed.title.trim()) problems.push({ code: 'title-review-required', state: 'open' });
      if (capture.representation === 'redacted') problems.push({ code: 'redacted-capture-review-required', state: 'open' });
      const candidate = { captureId: capture.id, source: { requestedUrl: capture.requestedUrl, finalUrl: capture.finalUrl,
        retrievedAt: capture.retrievedAt, representation: capture.representation, evidencePath: capture.localEvidencePath,
        evidenceSize: capture.evidenceSize, evidenceSha256: capture.evidenceSha256 },
      title: parsed.title, lang: parsed.lang, selector: selectors[capture.id], decodedEncoding: decoded.encoding,
      contentState: 'draft', contentExtent: null, reviewedAt: null, reviewRequired: true,
      processingNotes: [...decoded.notes, 'manual-content-boundary-and-completeness-review-required'],
      html: projected.html, uses: projected.uses, references: projected.references, sourceIds: projected.sourceIds, issues: problems };
      result.candidates.push(candidate);
      for (const problem of problems) issue(problem.code, capture.id, problem.occurrences ?? 1);
    } catch (error) { issue(error instanceof Problem ? error.code : 'invalid-capture', capture.id); }
  }
  result.summary = { batchId, captures: captures.length, candidates: result.candidates.length, openIssues: result.issues.length,
    openIssueOccurrences: result.issues.reduce((sum, problem) => sum + problem.occurrences, 0),
    manualReviewsRequired: result.candidates.length, claim: 'incomplete', networkRequests: 0, registryModified: false };
  return result;
}

export function writeImportResult(projectRoot, result) {
  const parent = ensureDirectory(projectRoot, '.migration/imports');
  const run = mkdtempSync(join(parent, 'run-')); const candidates = ensureDirectory(run, 'candidates');
  const candidateFiles = result.candidates.map((candidate, index) => {
    const name = `${String(index + 1).padStart(6, '0')}.json`;
    writeFileSync(join(candidates, name), JSON.stringify(candidate, null, 2) + '\n', { flag: 'wx' });
    return { captureId: candidate.captureId, path: `candidates/${name}` };
  });
  writeFileSync(join(run, 'report.json'), JSON.stringify({ summary: result.summary, issues: result.issues, candidateFiles }, null, 2) + '\n', { flag: 'wx' });
  return run;
}

export function parseImportArgs(args) {
  const values = {};
  for (let index = 0; index < args.length; index++) {
    const match = args[index].match(/^--(batch|selections)(?:=(.*))?$/);
    assert.ok(match && !Object.hasOwn(values, match[1]), 'import: unknown/duplicate argument');
    const value = match[2] ?? args[++index];
    assert.ok(typeof value === 'string' && value.length && !value.startsWith('--'), 'import: missing argument value');
    values[match[1]] = value;
  }
  assert.ok(ID.test(values.batch ?? '') && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(values.batch), 'import: --batch required');
  if (values.selections) {
    assert.doesNotThrow(() => safeRelativePath(values.selections), 'import: unsafe selections path');
    assert.ok(values.selections.startsWith('.migration/import-selections/') && values.selections.endsWith('.json'), 'import: local selections path required');
  }
  return { batchId: values.batch, selectionsPath: values.selections ?? null };
}

if (import.meta.main) {
  let parser;
  try {
    assertRuntime();
    const args = parseImportArgs(process.argv.slice(2));
    const json = (path) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readBoundedFile(PROJECT_ROOT, path, MAX_EVIDENCE_BYTES)));
    const registry = json('src/content/site/registry.json');
    const selections = args.selectionsPath ? json(args.selectionsPath) : {};
    const result = await importBatch({ registry, batchId: args.batchId, selections,
      readEvidence: (path, budget) => readBoundedFile(PROJECT_ROOT, path, budget),
      parseHtml: async (html, selector) => {
        if (!parser) {
          const { createInertParser } = await import('./inert-parser.mjs');
          const { createOfflineBrowserHost } = await import('./browser-host.mjs');
          parser = createInertParser({ host: createOfflineBrowserHost({
            executablePath: process.env.MIGRATION_BROWSER_PATH ?? 'C:/Program Files/Yandex/YandexBrowser/Application/browser.exe',
            tempParent: process.env.MIGRATION_BROWSER_TEMP ?? join(process.env.LOCALAPPDATA ?? '', 'Temp', 'opencode'),
          }) });
        }
        return parser.parse(html, selector);
      },
    });
    if (parser) {
      const cleanup = await parser.closeOwned(); parser = null;
      if (cleanup.state !== 'closed') throw Error('import: parser cleanup not confirmed');
    }
    const run = writeImportResult(PROJECT_ROOT, result);
    console.log(JSON.stringify({ ...result.summary, resultPath: relative(PROJECT_ROOT, run).replaceAll('\\', '/') }, null, 2));
    if (!result.candidates.length || result.issues.length) process.exitCode = 2;
  } catch { console.error('import: отказ; проверьте аргументы, локальные свидетельства и среду. Сеть не используется.'); process.exitCode = 1; }
  finally { if (parser) await parser.closeOwned(); }
}
