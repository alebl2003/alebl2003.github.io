'use strict';
// Pruebas automáticas: node --test scripts/test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const { parseDocx } = require('../lib/docx');
const RAG = require('../public/rag');
const root = path.join(__dirname, '..');
const seed = path.join(root, 'data', 'seed');
const docx = fs.readFileSync(path.join(seed, fs.readdirSync(seed).find(f => f.endsWith('.docx'))));
const k = parseDocx(docx, 'manual.docx');

test('el documento inicial se convierte en capítulos y tablas', () => {
  assert.strictEqual(k.meta.stats.chapters, 14);
  assert.strictEqual(k.meta.stats.graphicTables, 9);
  assert.strictEqual(k.meta.stats.unreadableImages, 0);
});

test('la búsqueda recupera el apartado correcto', () => {
  const index = RAG.buildIndex(k);
  const chapterOf = q => RAG.search(index, q, 5).map(h => h.chunk.chapterNum);
  assert.ok(chapterOf('qué debe contener la carta de encargo').some(n => n === 6 || n === 12));
  assert.ok(chapterOf('uso de inteligencia artificial en la auditoría').includes(13));
  assert.ok(chapterOf('información reservada excluida del acceso del auditor').includes(5));
  assert.ok(chapterOf('tokenización y pasarela de pagos Wompi').includes(14));
});

function start(env) {
  const child = spawn(process.execPath, [path.join(root, 'server.js')], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', ...env } });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', d => { const m = String(d).match(/localhost:(\d+)/); if (m) resolve({ child, url: 'http://127.0.0.1:' + m[1] }); });
    child.stderr.on('data', d => process.stderr.write(d));
    child.on('exit', c => reject(new Error('el servidor terminó: ' + c)));
  });
}

test('servidor: chat con una API simulada, administración y protección de claves', async () => {
  let received;
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      received = { key: req.headers['x-api-key'], body: JSON.parse(body) };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const e of [{ type: 'content_block_delta', delta: { type: 'text_delta', text: '### Según el manual\nPrueba [F1]' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }]) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      res.end();
    });
  });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aud-'));
  fs.cpSync(seed, path.join(dir, 'seed'), { recursive: true });
  const { child, url } = await start({ DATA_DIR: dir, ANTHROPIC_API_KEY: 'clave-de-prueba', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + fake.address().port, ADMIN_TOKEN: 'administrador-de-prueba' });
  try {
    for (const p of ['/', '/app.js', '/api/knowledge', '/api/status']) {
      const r = await fetch(url + p), t = await r.text();
      assert.strictEqual(r.status, 200, p);
      assert.ok(!t.includes('clave-de-prueba') && !t.includes('administrador-de-prueba'), p);
    }
    for (const p of ['/.env', '/server.js', '/../server.js', '/data/active.json']) assert.strictEqual((await fetch(url + p)).status, 404, p);
    const chat = await fetch(url + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: '¿Qué es un ROS?' }] }) });
    const events = (await chat.text()).trim().split('\n').map(JSON.parse);
    assert.deepStrictEqual(events.map(e => e.type), ['sources', 'delta', 'done']);
    assert.strictEqual(received.key, 'clave-de-prueba');
    assert.match(received.body.messages.at(-1).content, /FRAGMENTOS DEL MANUAL/);
    assert.strictEqual((await fetch(url + '/api/admin/versions')).status, 401);
    const admin = { 'x-admin-token': 'administrador-de-prueba' };
    const bad = await fetch(url + '/api/admin/upload?name=x.docx', { method: 'POST', headers: admin, body: 'no es un docx' });
    assert.strictEqual(bad.status, 422);
    const up = await fetch(url + '/api/admin/upload?name=nuevo.docx', { method: 'POST', headers: admin, body: docx });
    assert.strictEqual(up.status, 200);
    assert.strictEqual((await up.json()).meta.fileName, 'nuevo.docx');
  } finally {
    child.kill(); fake.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
