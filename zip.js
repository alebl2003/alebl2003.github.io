'use strict';
// Lector mínimo de archivos ZIP (formato .docx), sin dependencias externas.
const zlib = require('zlib');

const MAX_ENTRY = 40 * 1024 * 1024;
const MAX_TOTAL = 80 * 1024 * 1024;

function unzip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('El archivo no es un .docx válido.');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const entries = new Map();
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('El archivo .docx está dañado.');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), real = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extra + comment;
    total += real;
    if (real > MAX_ENTRY || total > MAX_TOTAL) throw new Error('El documento descomprimido es demasiado grande.');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (method !== 0 && method !== 8) continue;
    entries.set(name, () => method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY }));
  }
  return entries;
}

module.exports = { unzip };
