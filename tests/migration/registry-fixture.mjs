import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureProject } from './helpers.mjs';
import { PROJECT_ROOT, readProjectFile, ensureDirectory } from '../../tools/site/prepare.mjs';
import { createInitialRegistry } from '../../tools/site/seed-registry.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
export function registryFixture() {
  const projectRoot = fixtureProject();
  // Синтетика независима от развития реального состава и приватных raw-снимков.
  const registry = createInitialRegistry();
  function write(path, bytes) {
    const parts = path.split('/'); const name = parts.pop();
    const parent = ensureDirectory(projectRoot, parts.join('/'));
    writeFileSync(join(parent, name), bytes, { flag: 'wx' });
  }
  const proofs = new Set();
  function inspect(value) {
    if (typeof value === 'string' && /^(?:docs|specs)\/[\w./-]+(?:#[\w-]+)?$/.test(value)) proofs.add(value.split('#')[0]);
    else if (value && typeof value === 'object') for (const nested of Object.values(value)) inspect(nested);
  }
  inspect(registry);
  for (const path of proofs) write(path, readProjectFile(PROJECT_ROOT, path));
  write('docs/validation/synthetic-review.md', 'Synthetic fixture only; not a human approval or institute material.\n');
  const pending = registry.issues.find((issue) => issue.id === 'content-pending');
  pending.state = 'resolved'; pending.decisionRef = 'docs/validation/synthetic-review.md'; pending.resolvedAt = '2026-12-25';
  registry.discovery.pendingIssueIds = registry.issues.filter((issue) => issue.state === 'open').map((issue) => issue.id);
  function capture(id, addressId, bytes, type = 'text/html') {
    const url = registry.addresses.find((address) => address.id === addressId).originalUrl;
    const path = `.migration/snapshots/${id}/body.bin`; write(path, bytes);
    registry.captures.push({ id, addressId, batchId: 'batch-01', requestedUrl: url, finalUrl: url,
      retrievedAt: '2026-12-24T11:00:00.000Z', httpStatus: 200, contentType: type, declaredCharset: 'utf-8',
      representation: 'http-decoded-bytes', localEvidencePath: path, evidenceSize: bytes.length, evidenceSha256: hash(bytes),
      readMethod: 'synthetic fixture', verificationScope: 'Not source material', transportState: 'received', decodeState: 'decoded',
      issueIds: [], discoveredAddressIds: [], linkExtractionState: 'pending' });
    registry.discovery.visitedCaptureIds.push(id); return id;
  }
  for (const material of registry.materials) {
    const body = `<p>Reviewed synthetic fixture for ${material.id}.</p>`;
    material.contentState = 'reviewed'; material.contentExtent = 'full';
    material.bodyPath = `src/content/site/bodies/${material.id}.html`; write(material.bodyPath, body);
    material.reviewedAt = '2026-12-25'; material.reviewEvidenceRefs = ['docs/validation/synthetic-review.md']; material.issueIds = [];
    material.assetIds = []; // Синтетический текст не наследует неполученный реальный PDF.
    material.captureIds = [capture(`fixture-${material.id}`, material.primaryAddressId, Buffer.from(body))];
  }
  const save = () => {
    ensureDirectory(projectRoot, 'src/content/site');
    writeFileSync(join(projectRoot, 'src/content/site/registry.json'), JSON.stringify(registry, null, 2));
  };
  function addMaterial(id, path) {
    const address = { ...structuredClone(registry.addresses[0]), id: `address-${id}`, originalUrl: `https://www.microbe.ru/synthetic-${id}/`,
      relation: 'primary', materialId: id, assetId: null, classificationState: 'observed', inclusion: 'included',
      discoveredOnCaptureIds: [], observations: [{ kind: 'read', sourceUrl: `https://www.microbe.ru/synthetic-${id}/`,
        retrievedAt: '2026-12-24', evidenceRef: 'docs/validation/synthetic-review.md' }] };
    registry.addresses.push(address); registry.discovery.frontierAddressIds.push(address.id);
    const material = { ...structuredClone(registry.materials[0]), id, kind: 'reference', title: `Synthetic ${id}`, sectionId: 'about',
      targetPath: path, primaryAddressId: address.id, sourceAddressIds: [address.id], bodyPath: `src/content/site/bodies/${id}.html`, assetIds: [] };
    write(material.bodyPath, '<p>Additional synthetic material.</p>');
    material.captureIds = [capture(`fixture-${id}`, address.id, Buffer.from('<p>Additional synthetic material.</p>'))];
    registry.materials.push(material); return material;
  }
  function addAsset({ id = 'synthetic-document', image = false } = {}) {
    const format = image ? 'png' : 'pdf';
    const bytes = image ? Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=', 'base64') : Buffer.from('%PDF-1.4\n% synthetic local fixture, not an institute document\n');
    const address = { ...structuredClone(registry.addresses[0]), id: `address-${id}`, originalUrl: `https://www.microbe.ru/synthetic-${id}.${format}`,
      relation: 'file', materialId: null, assetId: id, classificationState: 'observed', inclusion: 'included', discoveredOnCaptureIds: [],
      observations: [{ kind: 'link', sourceUrl: registry.addresses[0].originalUrl, retrievedAt: '2026-12-24', evidenceRef: 'docs/validation/synthetic-review.md' }] };
    registry.addresses.push(address); registry.discovery.frontierAddressIds.push(address.id);
    const captureId = capture(`fixture-${id}`, address.id, bytes, image ? 'image/png' : 'application/pdf');
    const approvedPath = `src/content/site/assets/${id}/synthetic.${format}`; write(approvedPath, bytes);
    const asset = { id, kind: image ? 'image' : 'document', title: 'Synthetic local asset', format, sourceAddressIds: [address.id], captureId,
      revisionLabel: 'synthetic', rightsState: 'allowed', transferState: 'verified', approvedPath, byteSize: bytes.length,
      sha256: hash(bytes), documentTargetPath: image ? null : `files/${id}/synthetic.${format}`, alt: image ? 'Synthetic pixel' : null,
      decorative: false, uses: [], issueIds: [] };
    registry.assets.push(asset);
    const material = registry.materials[0]; const use = { id: `use-${id}`, materialId: material.id, targetId: id, targetKind: 'asset', sourceCaptureId: material.captureIds[0],
      originalHref: address.originalUrl, originalFragment: null, targetFragment: null, label: asset.title, contentId: `use-${id}`, state: 'verified' };
    registry.uses.push(use); asset.uses.push(use.id); material.assetIds.push(id);
    return { asset, use, bytes, tag: image ? `<img id="${use.contentId}" src="${address.originalUrl}" alt="${asset.alt}" width="1" height="1">` : `<a id="${use.contentId}" href="${address.originalUrl}">Synthetic PDF</a>` };
  }
  save();
  return { projectRoot, registry, save, write, capture, addMaterial, addAsset, hash };
}
