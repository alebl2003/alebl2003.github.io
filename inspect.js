'use strict';
const fs = require('fs'), path = require('path');
const { parseDocx } = require('../lib/docx');
const file = process.argv[2];
if (!file) { console.error('Uso: node scripts/inspect.js archivo.docx'); process.exit(1); }
const k = parseDocx(fs.readFileSync(file), path.basename(file));
console.log(k.meta);
for (const c of k.chapters) console.log(`${c.title}: ${c.blocks.length} bloques, ${c.blocks.filter(b => b.t === 'h').length} títulos, ${c.blocks.filter(b => b.t === 'table').length} tablas`);
if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(k));
