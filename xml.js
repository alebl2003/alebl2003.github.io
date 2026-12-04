'use strict';
// Analizador XML suficiente para las partes internas de un .docx.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = s => s.includes('&') ? s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m) : s;

function parse(source) {
  if (/<!DOCTYPE/i.test(source)) throw new Error('El documento contiene XML no permitido.');
  const root = { n: '#root', a: {}, c: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(source))) {
    if (m[5] !== undefined) { stack[stack.length - 1].c.push(decode(m[5])); continue; }
    if (!m[2]) continue;
    if (m[1]) { stack.pop(); continue; }
    const node = { n: m[2], a: {}, c: [] };
    const attr = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a;
    while ((a = attr.exec(m[3]))) node.a[a[1]] = decode(a[2] ?? a[3]);
    stack[stack.length - 1].c.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}

const kids = (node, name) => node ? node.c.filter(x => typeof x === 'object' && (!name || x.n === name)) : [];
const kid = (node, name) => node ? node.c.find(x => typeof x === 'object' && x.n === name) : undefined;
function* all(node, name) {
  for (const x of node.c) if (typeof x === 'object') { if (x.n === name) yield x; yield* all(x, name); }
}
const val = (node, name) => kid(node, name)?.a['w:val'];

module.exports = { parse, kids, kid, all, val };
