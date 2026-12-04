'use strict';
// Convierte el manual en Word en capítulos, apartados y bloques navegables.
const crypto = require('crypto');
const path = require('path').posix;
const { unzip } = require('./zip');
const X = require('./xml');
const { emfTable } = require('./emf');

const clean = s => s.replace(/[ \t]+/g, ' ').trim();
const cut = (s, n = 90) => s.length > n ? s.slice(0, n).trim() + '…' : s;
const on = node => node && !['0', 'false', 'none'].includes(node.a['w:val']);

function parseDocx(buffer, fileName) {
  const zip = unzip(buffer);
  const read = name => zip.has(name) ? zip.get(name)() : null;
  const xml = name => { const b = read(name); return b ? X.parse(b.toString('utf8')) : null; };
  const doc = xml('word/document.xml');
  if (!doc) throw new Error('El archivo no contiene un documento de Word.');

  const rels = new Map();
  const relsXml = xml('word/_rels/document.xml.rels');
  if (relsXml) for (const r of X.all(relsXml, 'Relationship')) rels.set(r.a.Id, { target: r.a.Target, external: r.a.TargetMode === 'External' });

  const styles = new Map();
  const stylesXml = xml('word/styles.xml');
  if (stylesXml) for (const s of X.all(stylesXml, 'w:style')) {
    styles.set(s.a['w:styleId'], { name: (X.val(s, 'w:name') || '').toLowerCase(), numPr: X.kid(X.kid(s, 'w:pPr'), 'w:numPr') });
  }

  /* ---------- Numeración y viñetas ---------- */
  const nums = new Map(), abstracts = new Map(), counters = new Map(), seenNum = new Set();
  const numXml = xml('word/numbering.xml');
  if (numXml) {
    for (const a of X.all(numXml, 'w:abstractNum')) {
      const levels = {};
      for (const l of X.kids(a, 'w:lvl')) levels[l.a['w:ilvl']] = { start: Number(X.val(l, 'w:start') ?? 1), fmt: X.val(l, 'w:numFmt'), text: X.val(l, 'w:lvlText') || '' };
      abstracts.set(a.a['w:abstractNumId'], levels);
    }
    for (const n of X.all(numXml, 'w:num')) {
      const over = {};
      for (const o of X.kids(n, 'w:lvlOverride')) { const v = X.val(o, 'w:startOverride'); if (v !== undefined) over[o.a['w:ilvl']] = Number(v); }
      nums.set(n.a['w:numId'], { abs: X.val(n, 'w:abstractNumId'), over });
    }
  }
  const roman = n => [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, '');
  const format = (n, fmt) => fmt === 'lowerLetter' ? String.fromCharCode(96 + (n - 1) % 26 + 1) : fmt === 'upperLetter' ? String.fromCharCode(64 + (n - 1) % 26 + 1) : fmt === 'lowerRoman' ? roman(n) : fmt === 'upperRoman' ? roman(n).toUpperCase() : String(n);
  function marker(numId, lvl) {
    const num = nums.get(numId), levels = num && abstracts.get(num.abs), def = levels?.[lvl];
    if (!def) return '•';
    if (def.fmt === 'bullet') return lvl > 0 ? '◦' : '•';
    if (def.fmt === 'none') return '';
    const c = counters.get(num.abs) || [];
    if (!seenNum.has(numId + ':' + lvl)) { seenNum.add(numId + ':' + lvl); if (num.over[lvl] !== undefined) c[lvl] = num.over[lvl] - 1; }
    c[lvl] = (c[lvl] ?? def.start - 1) + 1;
    c.length = Number(lvl) + 1;
    counters.set(num.abs, c);
    return def.text.replace(/%(\d)/g, (_, k) => format(c[k - 1] ?? levels[k - 1]?.start ?? 1, levels[k - 1]?.fmt));
  }

  /* ---------- Párrafos ---------- */
  const omitted = [], externalLinks = new Set();
  const stats = { chapters: 0, sections: 0, paragraphs: 0, wordTables: 0, graphicTables: 0, images: 0, unreadableImages: 0 };

  function readParagraph(p) {
    const pPr = X.kid(p, 'w:pPr');
    const styleId = X.val(pPr, 'w:pStyle');
    const style = styles.get(styleId)?.name || '';
    const runs = [], pictures = [], boxes = [];
    const add = (text, flags, url) => {
      if (!text) return;
      const last = runs[runs.length - 1];
      if (last && last[1] === flags && last[2] === url) last[0] += text;
      else runs.push(url ? [text, flags, url] : [text, flags]);
    };
    const walk = (node, url, flags) => {
      for (const x of node.c) {
        if (typeof x !== 'object') continue;
        switch (x.n) {
          case 'w:pPr': case 'w:rPr': case 'w:del': case 'w:instrText': case 'w:delText': case 'mc:Fallback': break;
          case 'w:r': {
            const r = X.kid(x, 'w:rPr');
            if (on(X.kid(r, 'w:vanish'))) break;
            walk(x, url, (on(X.kid(r, 'w:b')) ? 1 : 0) | (on(X.kid(r, 'w:i')) ? 2 : 0) | (on(X.kid(r, 'w:u')) ? 4 : 0));
            break;
          }
          case 'w:t': add(x.c.join(''), flags, url); break;
          case 'w:tab': add('\t', flags, url); break;
          case 'w:br': case 'w:cr': if (x.a['w:type'] !== 'page') add('\n', flags, url); break;
          case 'w:noBreakHyphen': add('-', flags, url); break;
          case 'w:sym': add(String.fromCodePoint(parseInt(x.a['w:char'] || '2022', 16)), flags, url); break;
          case 'w:hyperlink': {
            const rel = rels.get(x.a['r:id']);
            const link = rel?.external && /^https:\/\//i.test(rel.target) ? rel.target : undefined;
            if (link) externalLinks.add(clean([...X.all(x, 'w:t')].map(t => t.c.join('')).join('')) || link);
            walk(x, link, flags); break;
          }
          case 'a:blip': if (x.a['r:embed']) pictures.push(x.a['r:embed']); break;
          case 'v:imagedata': if (x.a['r:id']) pictures.push(x.a['r:id']); break;
          case 'w:txbxContent': boxes.push(...X.kids(x, 'w:p')); break;
          default: walk(x, url, flags);
        }
      }
    };
    walk(p, undefined, 0);
    // Quita saltos de línea sobrantes al inicio y al final del párrafo (el texto no cambia).
    if (runs.length) {
      runs[0][0] = runs[0][0].replace(/^\s*\n/, '');
      runs[runs.length - 1][0] = runs[runs.length - 1][0].replace(/\n\s*$/, '');
      for (const r of runs) r[0] = r[0].replace(/\n{3,}/g, '\n\n');
    }
    const text = runs.map(r => r[0]).join('');
    const numPr = X.kid(pPr, 'w:numPr') || styles.get(styleId)?.numPr;
    const numId = X.val(numPr, 'w:numId');
    const list = numId && numId !== '0' ? { numId, lvl: Number(X.val(numPr, 'w:ilvl') || 0) } : null;
    const bold = runs.some(r => r[0].trim()) && runs.every(r => !r[0].trim() || r[1] & 1);
    return { style, runs, text, list, bold, pictures, boxes };
  }

  function pictureBlocks(ids) {
    return ids.map(id => {
      const rel = rels.get(id);
      if (!rel || rel.external) { stats.unreadableImages++; return null; }
      const name = rel.target.startsWith('/') ? rel.target.slice(1) : path.join('word', rel.target);
      const data = read(name), ext = path.extname(name).toLowerCase();
      if (data && ext === '.emf') {
        const rows = emfTable(data);
        if (rows) { stats.graphicTables++; return { t: 'table', origin: 'grafico', rows: rows.map(r => r.map(s => ({ span: 1, blocks: [{ t: 'p', r: [[s, 0]] }] }))) }; }
      }
      const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' }[ext];
      if (data && mime) { stats.images++; return { t: 'img', src: `data:${mime};base64,${data.toString('base64')}` }; }
      stats.unreadableImages++;
      omitted.push(`Una imagen en formato ${ext || 'desconocido'} no pudo convertirse.`);
      return null;
    }).filter(Boolean);
  }

  function toBlocks(p) {
    const out = [];
    if (p.text.trim()) {
      stats.paragraphs++;
      if (p.list) out.push({ t: 'li', lvl: p.list.lvl, marker: marker(p.list.numId, p.list.lvl), r: p.runs });
      else out.push({ t: 'p', r: p.runs });
    }
    for (const box of p.boxes) out.push(...toBlocks(readParagraph(box)));
    out.push(...pictureBlocks(p.pictures));
    return out;
  }

  function readTable(tbl) {
    const rows = X.kids(tbl, 'w:tr').map(tr => X.kids(tr, 'w:tc').map(tc => {
      const pr = X.kid(tc, 'w:tcPr'), vm = X.kid(pr, 'w:vMerge'), blocks = [];
      for (const x of X.kids(tc)) {
        if (x.n === 'w:p') blocks.push(...toBlocks(readParagraph(x)));
        else if (x.n === 'w:tbl') blocks.push(readTable(x));
      }
      const cell = { span: Number(X.val(pr, 'w:gridSpan') || 1), blocks };
      if (vm) cell.vmerge = vm.a['w:val'] === 'restart' ? 'start' : 'cont';
      return cell;
    }));
    return { t: 'table', rows };
  }

  /* ---------- Capítulos y apartados ---------- */
  const chapters = [], front = [], ids = new Set(), warnings = [];
  let chapter = null, depth = 1, index = 0;
  const unique = id => { let out = id, i = 2; while (ids.has(out)) out = `${id}-${i++}`; ids.add(out); return out; };

  const body = X.kid(X.kid(doc, 'w:document'), 'w:body');
  const flat = [];
  (function expand(node) {
    for (const x of X.kids(node)) {
      if (x.n === 'w:p' || x.n === 'w:tbl') flat.push(x);
      else if (x.n !== 'w:sectPr') expand(x);
    }
  })(body);

  for (const el of flat) {
    index++;
    if (el.n === 'w:tbl') {
      const t = readTable(el); t.b = index; stats.wordTables++;
      if (chapter) chapter.blocks.push(t); else front.push(t);
      continue;
    }
    const p = readParagraph(el);
    const text = clean(p.text.replace(/\n/g, ' '));
    if (/^(heading 1|título 1)$/.test(p.style) && text) {
      const m = text.match(/^(?:cap[ií]tulo\s+)?(\d+)\s*[.:]?\s*(.*)$/i);
      const num = m ? Number(m[1]) : (chapter ? chapter.num + 1 : 1);
      chapter = { id: unique('cap-' + num), num, title: text, short: m && m[2] ? m[2] : text, blocks: [], b: index };
      chapters.push(chapter); depth = 1;
      stats.paragraphs++;
      continue;
    }
    if (!chapter) { for (const b of toBlocks(p)) front.push({ ...b, b: index }); continue; }

    const numbered = text.match(/^(\d+(?:\.\d+)+)\.?\s*(?=\D)/);
    const sameChapter = numbered && Number(numbered[1].split('.')[0]) === chapter.num;
    const styled = /^(subtitle|subtítulo|heading [2-6]|título [2-6])$/.test(p.style);
    let heading = null;
    if (text && sameChapter && text.length <= 160 && !p.pictures.length) {
      const level = Math.min(5, numbered[1].split('.').length);
      heading = { level, num: numbered[1], title: text.slice(numbered[0].length).trim() };
      depth = level;
    } else if (text && (styled || (p.bold && !p.list && text.length <= 120 && !/[.\n]$/.test(text) && !p.text.trim().includes('\n') && !/^[[*]/.test(text)))) {
      const hasNumbered = chapter.blocks.some(b => b.t === 'h' && b.num);
      heading = { level: styled || !hasNumbered ? 2 : Math.min(5, depth + 1), num: null, title: text };
    }
    if (heading) {
      stats.paragraphs++;
      if (heading.num) stats.sections++;
      chapter.blocks.push({ t: 'h', ...heading, text, id: unique(heading.num ? 's-' + heading.num.replace(/\./g, '-') : 'h-' + index), b: index });
      chapter.blocks.push(...pictureBlocks(p.pictures).map(b => ({ ...b, b: index })));
    } else {
      toBlocks(p).forEach((b, i) => chapter.blocks.push({ ...b, b: i ? `${index}-${i}` : index }));
    }
  }
  if (!chapters.length) throw new Error('No se encontraron capítulos. Los títulos de capítulo deben usar el estilo «Título 1».');
  stats.chapters = chapters.length;

  /* ---------- Informe de omisiones y observaciones ---------- */
  const frontText = front.filter(b => b.r).map(b => clean(b.r.map(r => r[0]).join(''))).filter(Boolean);
  if (front.length) omitted.unshift(`Texto anterior al primer capítulo, no incluido como capítulo: ${frontText.map(t => `«${cut(t, 60)}»`).join(', ')}${front.some(b => b.t !== 'p') ? ' (además de tablas o imágenes)' : ''}.`);
  if (externalLinks.size) omitted.push(`Archivos externos enlazados que no están dentro del Word (se conserva el enlace, no su contenido): ${[...externalLinks].map(t => `«${cut(t, 70)}»`).join(', ')}.`);

  for (let i = 1; i < chapters.length; i++) {
    for (let n = chapters[i - 1].num + 1; n < chapters[i].num; n++) warnings.push(`La numeración de capítulos salta el número ${n}.`);
  }
  const numbers = new Map(), repeated = new Map();
  const blockText = b => (b.r ? b.r.map(r => r[0]).join('') : b.text || '').replace(/[^\S\n]+/g, ' ').trim();
  const notes = /\.[a-z]{2,}(\.[a-z]{2,})*\+\d+|^FALTA$|AGREGAR HIPERV[IÍ]NCULO|PARTE DE [A-ZÁÉÍÓÚ]{4,}|^Aquí tienes|\*\*/;
  for (const c of chapters) {
    for (const b of c.blocks) {
      const text = blockText(b);
      if (b.t === 'h' && b.num) numbers.set(b.num, (numbers.get(b.num) || 0) + 1);
      if (b.t === 'h' && /[{}]/.test(text)) warnings.push(`El título «${text}» contiene un carácter suelto.`);
      if (notes.test(text)) warnings.push(`Posible nota de redacción o texto pendiente en el capítulo ${c.num}: «${cut(text)}».`);
      const next = c.blocks[c.blocks.indexOf(b) + 1];
      if (/\b(de|del) ?\)|\b(de|del)\.( |$)|\bde: +[A-ZÁÉÍÓÚ]/.test(text) || (/\bde:$/.test(text) && next && /^•/.test(blockText(next)))) warnings.push(`Posible nombre o palabra faltante en el capítulo ${c.num}: «${cut(text)}».`);
      const stray = b.t !== 'h' && text.match(/^(\d+)\.(\d+)\s+\D/);
      if (stray && Number(stray[1]) !== c.num) warnings.push(`En el capítulo ${c.num} aparece un párrafo numerado como ${stray[1]}.${stray[2]}: «${cut(text, 70)}».`);
      if ((b.t === 'p' || b.t === 'li') && text.length > 100) {
        const key = c.num + '|' + text;
        repeated.set(key, (repeated.get(key) || 0) + 1);
      }
    }
    if (!c.blocks.length) warnings.push(`El capítulo ${c.num} no tiene contenido.`);
  }
  for (const [n, k] of numbers) {
    if (k > 1) warnings.push(`El apartado ${n} aparece ${k} veces como título.`);
    const parts = n.split('.').map(Number), last = parts.pop();
    for (let i = last - 1; i > 0; i--) {
      const prev = [...parts, i].join('.');
      if (numbers.has(prev)) break;
      warnings.push(`No existe un título con la numeración ${prev}.`);
    }
  }
  for (const [key, k] of repeated) if (k > 1) { const [c, text] = key.split('|'); warnings.push(`Párrafo repetido ${k} veces (capítulo ${c}): «${cut(text)}».`); }

  return {
    meta: {
      system: 'Sistema Digital de Consulta de Auditoría', fileName,
      version: crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 10),
      processedAt: new Date().toISOString(), stats, warnings: [...new Set(warnings)], omitted,
    },
    chapters,
  };
}

module.exports = { parseDocx };
