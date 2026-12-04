'use strict';
// Reconstruye como tabla de texto las tablas pegadas desde Excel como imagen EMF.
// Lee los registros de texto (posición y contenido) y los rellenos que delimitan filas.

function emfTable(buf) {
  if (buf.length < 44 || buf.readUInt32LE(0) !== 1 || buf.readUInt32LE(40) !== 0x464d4520) return null;
  const texts = [], edges = [];
  for (let o = 0; o + 8 <= buf.length;) {
    const type = buf.readUInt32LE(o), size = buf.readUInt32LE(o + 4);
    if (size < 8 || o + size > buf.length) break;
    if (type === 84) { // EMR_EXTTEXTOUTW
      const x = buf.readInt32LE(o + 36), y = buf.readInt32LE(o + 40);
      const n = buf.readUInt32LE(o + 44), off = buf.readUInt32LE(o + 48);
      const s = buf.toString('utf16le', o + off, o + off + 2 * n);
      if (s.trim()) texts.push({ x, y, s });
    } else if (type === 76) { // EMR_BITBLT (rellenos de filas)
      const y = buf.readInt32LE(o + 28), w = buf.readInt32LE(o + 32), h = buf.readInt32LE(o + 36);
      if (w > 20 && h > 8) edges.push(y, y + h);
    } else if (type === 30) { // EMR_INTERSECTCLIPRECT (celdas)
      edges.push(buf.readInt32LE(o + 12), buf.readInt32LE(o + 20));
    }
    o += size;
  }
  if (!texts.length) return null;

  const lines = [];
  for (const e of edges.sort((a, b) => a - b)) if (!lines.length || e - lines[lines.length - 1] > 4) lines.push(e);
  const rowOf = y => { let r = 0; while (r < lines.length && y + 8 >= lines[r]) r++; return r; };

  const first = Math.min(...texts.map(t => rowOf(t.y)));
  const header = texts.filter(t => rowOf(t.y) === first).sort((a, b) => a.x - b.x);
  const cols = [];
  for (const t of header) if (!cols.length || t.x - cols[cols.length - 1] > 30) cols.push(t.x);
  const colOf = x => { let c = 0; while (c + 1 < cols.length && x >= cols[c + 1] - 6) c++; return c; };

  const rows = new Map();
  for (const t of texts) {
    const r = rowOf(t.y), c = colOf(t.x);
    if (!rows.has(r)) rows.set(r, cols.map(() => []));
    rows.get(r)[c].push(t);
  }
  const join = parts => {
    // Agrupa por línea visual (tolerancia vertical) y ordena cada línea de izquierda a derecha.
    parts.sort((a, b) => a.y - b.y);
    const visual = [];
    for (const p of parts) {
      const last = visual[visual.length - 1];
      if (last && p.y - last.y < 8) last.items.push(p); else visual.push({ y: p.y, items: [p] });
    }
    return visual.map(l => l.items.sort((a, b) => a.x - b.x).map(p => p.s).join('')).join(' ').replace(/\s+/g, ' ').trim();
  };
  return [...rows.keys()].sort((a, b) => a - b).map(r => rows.get(r).map(join));
}

module.exports = { emfTable };
