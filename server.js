'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const RAG = require('./public/rag');
const { createStore } = require('./lib/store');
const { streamClaude } = require('./lib/claude');

// Carga .env sin dependencias; las variables del sistema tienen prioridad.
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
}
const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '127.0.0.1',
  apiKey: process.env.ANTHROPIC_API_KEY || '',
  model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
  baseUrl: process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
  adminToken: process.env.ADMIN_TOKEN || '',
  dataDir: path.resolve(__dirname, process.env.DATA_DIR || 'data'),
};
const adminEnabled = config.adminToken.length >= 12;
if (config.adminToken && !adminEnabled) console.warn('ADMIN_TOKEN ignorado: debe tener al menos 12 caracteres.');

const store = createStore(config.dataDir);
store.init();

const FILES = {
  '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'],
  '/styles.css': ['styles.css', 'text/css'], '/rag.js': ['rag.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript'],
};
const SECURITY = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

const json = (res, code, data) => {
  res.writeHead(code, { ...SECURITY, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
};
class HttpError extends Error { constructor(code, message) { super(message); this.code = code; } }

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', d => {
      size += d.length;
      if (size > limit) { reject(new HttpError(413, 'El contenido enviado es demasiado grande.')); req.resume(); }
      else parts.push(d);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

const hits = new Map();
function limited(key, max, windowMs = 60000) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const list = (hits.get(key) || []).filter(t => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  return list.length > max;
}

function requireAdmin(req) {
  if (!adminEnabled) throw new HttpError(403, 'La administración está desactivada en este servidor.');
  if (limited('admin:' + req.socket.remoteAddress, 30)) throw new HttpError(429, 'Demasiados intentos. Espere un minuto.');
  const hash = s => crypto.createHash('sha256').update(String(s)).digest();
  if (!crypto.timingSafeEqual(hash(req.headers['x-admin-token'] || ''), hash(config.adminToken))) throw new HttpError(401, 'Clave de administrador incorrecta.');
}

async function chat(req, res) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Formato no admitido.');
  if (limited('chat:' + req.socket.remoteAddress, 20)) throw new HttpError(429, 'Demasiadas consultas. Espere un minuto.');
  let messages;
  try { messages = JSON.parse(await readBody(req, 200000)).messages; } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'Solicitud no válida.'); }
  const valid = Array.isArray(messages) && messages.length > 0 && messages.length <= 12 && messages.every(m =>
    m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string' && m.content.trim() && m.content.length <= (m.role === 'user' ? 2000 : 40000));
  if (!valid || messages[messages.length - 1].role !== 'user') throw new HttpError(400, 'Solicitud no válida.');
  const turns = messages.map(m => ({ role: m.role, content: m.content }));
  while (turns[0].role !== 'user') turns.shift();

  const { knowledge, index } = store.get();
  const found = RAG.retrieve(index, turns, 12);
  const question = turns[turns.length - 1].content;
  res.writeHead(200, { ...SECURITY, 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
  const send = event => res.write(JSON.stringify(event) + '\n');
  send({ type: 'sources', sources: RAG.sourceList(found, question) });
  if (!config.apiKey) { send({ type: 'fallback' }); return res.end(); }

  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const timer = setTimeout(() => abort.abort(), 120000);
  try {
    const result = await streamClaude({
      ...config, signal: abort.signal,
      system: `${RAG.RULES}\n\nÍNDICE DEL MANUAL (solo orientación)\n${RAG.outline(knowledge)}`,
      messages: [...turns.slice(0, -1), { role: 'user', content: `${RAG.buildContext(found, knowledge.meta)}\n\nPREGUNTA: ${question}` }],
      onText: text => send({ type: 'delta', text }),
    });
    send({ type: 'done', truncated: result.truncated });
  } catch (e) {
    console.error('Consulta fallida:', e.message);
    if (!res.destroyed) send({ type: 'error', error: abort.signal.aborted ? 'La consulta tardó demasiado.' : e.message });
  } finally {
    clearTimeout(timer);
    res.end();
  }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://local');
  const route = `${req.method} ${url.pathname}`;
  if (req.method === 'GET' && Object.hasOwn(FILES, url.pathname)) {
    const [file, type] = FILES[url.pathname];
    res.writeHead(200, { ...SECURITY, 'content-type': type + '; charset=utf-8', 'cache-control': 'no-cache' });
    return res.end(fs.readFileSync(path.join(__dirname, 'public', file)));
  }
  if (route === 'GET /api/knowledge') return json(res, 200, store.get().knowledge);
  if (route === 'GET /api/status') return json(res, 200, { assistant: Boolean(config.apiKey), admin: adminEnabled });
  if (route === 'POST /api/chat') return chat(req, res);
  if (url.pathname.startsWith('/api/admin/')) {
    requireAdmin(req);
    if (route === 'GET /api/admin/versions') return json(res, 200, { versions: store.list() });
    if (route === 'POST /api/admin/activate') {
      try { store.activate(url.searchParams.get('version') || ''); } catch (e) { throw new HttpError(400, e.message); }
      return json(res, 200, { ok: true });
    }
    if (route === 'POST /api/admin/upload') {
      const name = path.basename(url.searchParams.get('name') || 'manual.docx').slice(0, 150);
      if (!name.toLowerCase().endsWith('.docx')) throw new HttpError(400, 'Solo se admiten archivos .docx.');
      const body = await readBody(req, 20 * 1024 * 1024);
      let result;
      try { result = store.add(body, name); } catch (e) { console.error(e); throw new HttpError(422, 'No se pudo procesar el documento: ' + e.message); }
      return json(res, 200, { meta: result.knowledge.meta, fragments: result.index.chunks.length });
    }
  }
  throw new HttpError(404, 'No encontrado.');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(e => {
    if (!(e instanceof HttpError)) console.error(e);
    if (res.headersSent) return res.end();
    json(res, e instanceof HttpError ? e.code : 500, { error: e instanceof HttpError ? e.message : 'Error interno del servidor.' });
  });
});
server.listen(config.port, config.host, () => {
  const { knowledge, index } = store.get();
  console.log(`Sistema Digital de Consulta de Auditoría: http://localhost:${server.address().port}`);
  console.log(`Documento: ${knowledge.meta.fileName} (${knowledge.meta.version}) · ${knowledge.meta.stats.chapters} capítulos · ${index.chunks.length} fragmentos`);
  console.log(config.apiKey ? `Asistente activo con ${config.model}` : 'Sin ANTHROPIC_API_KEY: el asistente muestra fragmentos del manual.');
});
