'use strict';
// Versiones del documento de conocimiento guardadas en disco.
const fs = require('fs');
const path = require('path');
const { parseDocx } = require('./docx');
const RAG = require('../public/rag');

function createStore(dataDir) {
  const versions = path.join(dataDir, 'versions');
  const pointer = path.join(dataDir, 'active.json');
  fs.mkdirSync(versions, { recursive: true });
  let current = null;

  const write = (file, data) => { fs.writeFileSync(file + '.tmp', data); fs.renameSync(file + '.tmp', file); };
  const dirOf = v => {
    if (!/^[0-9a-f]{10}$/.test(v)) throw new Error('Versión no válida.');
    return path.join(versions, v);
  };

  function activate(version) {
    const file = path.join(dirOf(version), 'knowledge.json');
    if (!fs.existsSync(file)) throw new Error('La versión solicitada no existe.');
    const knowledge = JSON.parse(fs.readFileSync(file, 'utf8'));
    const index = RAG.buildIndex(knowledge);
    write(pointer, JSON.stringify({ version }));
    current = { knowledge, index };
    return current;
  }

  function add(buffer, fileName) {
    const knowledge = parseDocx(buffer, fileName);
    if (!RAG.buildIndex(knowledge).chunks.length) throw new Error('El documento no contiene texto que consultar.');
    const dir = dirOf(knowledge.meta.version);
    fs.mkdirSync(dir, { recursive: true });
    write(path.join(dir, 'manual.docx'), buffer);
    write(path.join(dir, 'knowledge.json'), JSON.stringify(knowledge));
    return activate(knowledge.meta.version);
  }

  function list() {
    return fs.readdirSync(versions).filter(v => fs.existsSync(path.join(versions, v, 'knowledge.json'))).map(v => {
      const { meta } = JSON.parse(fs.readFileSync(path.join(versions, v, 'knowledge.json'), 'utf8'));
      return { version: v, fileName: meta.fileName, processedAt: meta.processedAt, active: current?.knowledge.meta.version === v };
    }).sort((a, b) => b.processedAt.localeCompare(a.processedAt));
  }

  function init() {
    if (fs.existsSync(pointer)) return activate(JSON.parse(fs.readFileSync(pointer, 'utf8')).version);
    const seed = path.join(dataDir, 'seed');
    const file = fs.existsSync(seed) && fs.readdirSync(seed).find(f => f.toLowerCase().endsWith('.docx'));
    if (!file) throw new Error('No hay documento inicial. Copie un .docx en data/seed/.');
    return add(fs.readFileSync(path.join(seed, file)), file);
  }

  return { init, add, activate, list, get: () => current };
}

module.exports = { createStore };
