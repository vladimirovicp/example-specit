import test from 'node:test';
import assert from 'node:assert/strict';
import { auditOutput } from '../../tools/site/audit.mjs';

const PDF = Buffer.from('%PDF-1.4 synthetic bytes');
function fixture() {
  return new Map([['index.html', '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="./assets/main.css"><script type="module" src="./assets/main.js"></script><main id="main"><a href="./files/doc/synthetic.pdf">Synthetic PDF</a></main>'],
    ['assets/main.css', 'body { color:black }'], ['assets/main.js', 'export {};'], ['files/doc/synthetic.pdf', PDF]]);
}
const documents = () => new Map([['files/doc/synthetic.pdf', PDF]]);
test('output documents: only explicit byte-equal files allowed; legacy audit still denies them by default', () => {
  assert.throws(() => auditOutput(fixture(), { pages: ['index.html'] }), /unexpected/);
  auditOutput(fixture(), { pages: ['index.html'], documents: documents() });
});
for (const [label, change] of [
  ['modified file', (f) => f.set('files/doc/synthetic.pdf', Buffer.from('changed'))],
  ['missing file', (f) => f.delete('files/doc/synthetic.pdf')],
  ['unapproved file', (f) => f.set('files/doc/other.pdf', PDF)],
  ['unused file', (f) => f.set('index.html', f.get('index.html').replace('<a href="./files/doc/synthetic.pdf">Synthetic PDF</a>', '<p>No link</p>'))],
]) test(`output documents: ${label} refuses`, () => {
  const files = fixture(); change(files);
  assert.throws(() => auditOutput(files, { pages: ['index.html'], documents: documents() }));
});
