import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT, ensureDirectory } from '../site/prepare.mjs';

// Внутренний append-only sink. Не импортирует реестр, не создаёт reviewed Capture,
// не удаляет даже пустые/неполные следы предыдущей попытки и не возобновляет порции.
export function createCollectionStore({ projectRoot = PROJECT_ROOT } = {}) {
  let batchId = null;
  let finished = false;
  let nextAttempt = 1;

  function writeNew(relative, value) {
    const parts = relative.split('/');
    const name = parts.pop();
    const parent = ensureDirectory(projectRoot, parts.join('/'));
    writeFileSync(join(parent, name), value, { flag: 'wx' });
  }
  function json(relative, value) { writeNew(relative, JSON.stringify(value, null, 2) + '\n'); }
  function active() { assert.ok(batchId && !finished, 'collection store: active reservation required'); }

  return {
    async begin(report) {
      assert.equal(batchId, null, 'collection store: sink cannot be reused');
      assert.ok(typeof report.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(report.id) &&
        !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(report.id), 'collection store: Batch.id');
      assert.equal(report.reportPath, `.migration/batches/${report.id}/report.json`, 'collection store: reportPath');
      const parent = ensureDirectory(projectRoot, '.migration/batches');
      // Не recursive: существование папки, файла или junction всегда означает отказ.
      mkdirSync(join(parent, report.id));
      batchId = report.id;
      json(`.migration/batches/${batchId}/reservation.json`, { id: batchId, approvalRef: report.approvalRef,
        approvedAt: report.approvedAt, scopeSha256: report.scopeSha256, startedAt: report.startedAt,
        state: 'reserved', note: 'Reservation is not evidence of completion or permission to replay.' });
    },
    async saveAttempt(attempt, bytes) {
      active();
      assert.equal(attempt.id, `${batchId}-${nextAttempt}`, 'collection store: attempt order/id');
      assert.ok(bytes instanceof Uint8Array, 'collection store: bytes required');
      assert.equal(attempt.storedBodyBytes, bytes.byteLength, 'collection store: storedBodyBytes');
      assert.equal(attempt.bodySha256, createHash('sha256').update(bytes).digest('hex'), 'collection store: bodySha256');
      nextAttempt++;
      const parent = ensureDirectory(projectRoot, '.migration/snapshots');
      mkdirSync(join(parent, attempt.id));
      const prefix = `.migration/snapshots/${attempt.id}`;
      writeNew(`${prefix}/body.bin`, bytes);
      json(`${prefix}/attempt.json`, { schemaVersion: 1, representation: 'http-decoded-bytes',
        localEvidencePath: `${prefix}/body.bin`, attempt });
    },
    async finish(report) {
      active();
      assert.equal(report.id, batchId, 'collection store: report Batch.id');
      assert.equal(report.reportPath, `.migration/batches/${batchId}/report.json`, 'collection store: reportPath');
      assert.ok(['completed', 'stopped'].includes(report.state), 'collection store: final state');
      finished = true;
      json(report.reportPath, report);
    },
  };
}
