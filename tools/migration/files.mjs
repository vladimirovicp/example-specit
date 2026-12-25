import assert from 'node:assert/strict';
import { lstatSync, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';

export function safeRelativePath(value) {
  assert.ok(typeof value === 'string' && !isAbsolute(value) && value.length, 'import filesystem: relative path required');
  const parts = value.split('/');
  assert.ok(parts.every((part) => /^[\w.-]+$/.test(part) && !['.', '..'].includes(part) && !part.endsWith('.') &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)), 'import filesystem: unsafe path');
  return parts;
}

// Однопользовательская модель проекта: не следует symlink/junction и не читает весь большой файл до проверки лимита.
export function readBoundedFile(root, relative, maxBytes) {
  assert.ok(Number.isSafeInteger(maxBytes) && maxBytes > 0, 'import filesystem: byte limit');
  const rootInfo = lstatSync(root);
  assert.ok(rootInfo.isDirectory() && !rootInfo.isSymbolicLink(), 'import filesystem: root directory required');
  const parts = safeRelativePath(relative);
  let path = root; let before;
  for (const [index, part] of parts.entries()) {
    path = join(path, part); const info = lstatSync(path);
    assert.ok(!info.isSymbolicLink(), 'import filesystem: symbolic link not allowed');
    assert.ok(index === parts.length - 1 ? info.isFile() : info.isDirectory(), 'import filesystem: regular file/path required');
    before = info;
  }
  assert.ok(before.size <= maxBytes, 'import filesystem: byte limit exceeded');
  const fd = openSync(path, 'r');
  try {
    const info = fstatSync(fd);
    assert.ok(info.isFile() && info.ino === before.ino && info.dev === before.dev, 'import filesystem: file changed during open');
    assert.ok(info.size <= maxBytes && Number.isSafeInteger(info.size), 'import filesystem: byte limit exceeded');
    const buffer = Buffer.alloc(info.size); let offset = 0;
    while (offset < buffer.length) {
      const read = readSync(fd, buffer, { offset, length: Math.min(65536, buffer.length - offset), position: offset });
      assert.ok(read > 0, 'import filesystem: incomplete file'); offset += read;
    }
    const tail = Buffer.alloc(1);
    assert.equal(readSync(fd, tail, { position: offset }), 0, 'import filesystem: file grew during read');
    const after = fstatSync(fd);
    assert.ok(after.size === info.size && after.mtimeMs === info.mtimeMs, 'import filesystem: file changed during read');
    return buffer;
  } finally { closeSync(fd); }
}
