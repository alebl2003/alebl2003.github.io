'use strict';
// Genera una versión autónoma (un solo HTML) con el contenido del documento incrustado.
const fs = require('fs'), path = require('path');
const { parseDocx } = require('../lib/docx');
const root = path.join(__dirname, '..');
const seed = path.join(root, 'data', 'seed');
const file = process.argv[2] || path.join(seed, fs.readdirSync(seed).find(f => f.endsWith('.docx')));
const read = f => fs.readFileSync(path.join(root, 'public', f), 'utf8');
const knowledge = JSON.stringify(parseDocx(fs.readFileSync(file), path.basename(file))).replace(/</g, '\\u003c');
const html = read('index.html')
  .replace('<link rel="stylesheet" href="/styles.css">', () => `<style>${read('styles.css')}</style>`)
  .replace('<script src="/rag.js"></script>', () => `<script type="application/json" id="knowledge">${knowledge}</script>\n<script>${read('rag.js')}</script>`)
  .replace('<script src="/app.js"></script>', () => `<script>${read('app.js')}</script>`);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'index.html'), html);
console.log('dist/index.html', (html.length / 1024).toFixed(0), 'KB');
