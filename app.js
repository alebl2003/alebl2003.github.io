'use strict';
(async function () {
  const $ = s => document.querySelector(s);
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.flat(Infinity).filter(x => x != null && x !== false));
    return n;
  };
  const main = $('#main'), side = $('#side'), chatBox = $('#chat'), log = $('#log');

  /* ---------- Origen de datos: servidor propio o versión de demostración incrustada ---------- */
  const embedded = document.getElementById('knowledge');
  const isStatic = Boolean(embedded);
  let K, status = { assistant: false, admin: false };
  try {
    if (isStatic) K = JSON.parse(embedded.textContent);
    else {
      const [a, b] = await Promise.all([fetch('/api/knowledge'), fetch('/api/status')]);
      if (!a.ok || !b.ok) throw new Error();
      K = await a.json(); status = await b.json();
    }
  } catch {
    main.replaceChildren(el('p', {}, 'No se pudo cargar el manual. Compruebe que el servidor esté en ejecución y recargue la página.'));
    return;
  }
  let index = RAG.buildIndex(K);
  const anchors = new Map(); // id o bloque -> capítulo
  const mapAnchors = () => { anchors.clear(); K.chapters.forEach(c => { anchors.set(c.id, c); c.blocks.forEach(b => { if (b.id) anchors.set(b.id, c); anchors.set('b' + b.b, c); }); }); };
  mapAnchors();

  // Apartados numerados; si el capítulo no numera sus apartados, se usan sus subtítulos.
  const headingList = c => { const n = c.blocks.filter(b => b.t === 'h' && b.num); return n.length ? n : c.blocks.filter(b => b.t === 'h'); };

  /* ---------- Menú lateral ---------- */
  function buildSide() {
    side.replaceChildren(
      el('a', { href: '#inicio', 'data-id': 'inicio' }, 'Inicio'),
      el('a', { href: '#biblioteca', 'data-id': 'biblioteca' }, 'Biblioteca digital'),
      el('a', { href: '#tablas', 'data-id': 'tablas' }, 'Tablas y formularios'),
      el('a', { href: '#documento', 'data-id': 'documento' }, 'Documento y versiones'),
      el('h2', {}, 'Capítulos del manual'),
      ...K.chapters.map(c => el('details', { 'data-ch': c.id },
        el('summary', {}, el('a', { href: '#' + c.id, 'data-id': c.id }, el('span', { class: 'n' }, String(c.num)), el('span', {}, c.short))),
        el('div', { class: 'subs' }, headingList(c).map(h => el('a', { href: '#' + h.id, 'data-id': h.id, class: 'l' + h.level }, h.text))))));
  }
  function markSide(id) {
    side.querySelectorAll('a.on').forEach(a => a.classList.remove('on'));
    const ch = anchors.get(id);
    side.querySelectorAll('details').forEach(d => { if (ch && d.dataset.ch === ch.id) d.open = true; });
    const a = side.querySelector(`a[data-id="${CSS.escape(id)}"]`);
    if (a) { a.classList.add('on'); a.scrollIntoView({ block: 'nearest' }); }
  }
  const setMenu = open => { side.classList.toggle('open', open); $('#scrim').hidden = !open; $('#menuBtn').setAttribute('aria-expanded', open); };
  $('#menuBtn').onclick = () => setMenu(!side.classList.contains('open'));
  $('#scrim').onclick = () => setMenu(false);
  side.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });

  /* ---------- Representación del contenido ---------- */
  const runs = r => (r || []).map(([text, f, url]) => {
    let n = document.createTextNode(text);
    if (url && /^https:\/\//i.test(url)) n = el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, n);
    if (f & 1) n = el('strong', {}, n);
    if (f & 2) n = el('em', {}, n);
    if (f & 4) n = el('u', {}, n);
    return n;
  });
  function block(b, inCell) {
    const id = b.b ? { id: 'b' + b.b } : {};
    if (b.t === 'h') return el('h' + Math.min(5, b.level), { id: b.id }, el('span', { id: 'b' + b.b }, b.text));
    if (b.t === 'li') return el('div', { ...id, class: 'li', style: `margin-left:${b.lvl * (inCell ? 14 : 24) + (inCell ? 0 : 6)}px` }, el('i', {}, b.marker), el('div', {}, runs(b.r)));
    if (b.t === 'img') return el('img', { ...id, src: b.src, alt: 'Imagen del manual' });
    if (b.t === 'table') return table(b);
    return el('p', id, runs(b.r));
  }
  function table(b) {
    const rows = b.rows.map((r, i) => el('tr', {}, r.map((c, j) => {
      if (c.vmerge === 'cont') return null;
      let span = 1;
      if (c.vmerge === 'start') for (let k = i + 1; k < b.rows.length && b.rows[k][j]?.vmerge === 'cont'; k++) span++;
      return el(i === 0 ? 'th' : 'td', { colspan: c.span, rowspan: span > 1 ? span : null }, c.blocks.map(x => block(x, true)));
    })));
    const t = el('table', {}, el('tbody', {}, rows));
    const copy = el('button', { type: 'button', onclick: async () => {
      const text = [...t.rows].map(r => [...r.cells].map(c => c.textContent.replace(/\s+/g, ' ').trim()).join('\t')).join('\n');
      try { await navigator.clipboard.writeText(text); copy.textContent = 'Copiada'; } catch { copy.textContent = 'No se pudo copiar'; }
      setTimeout(() => copy.textContent = 'Copiar tabla', 1800);
    } }, 'Copiar tabla');
    return el('div', { class: 'tbl', ...(b.b ? { id: 'b' + b.b } : {}) },
      el('div', { class: 'tools' }, el('span', {}, b.origin === 'grafico' ? 'Tabla reconstruida desde un gráfico del Word' : ''), copy),
      el('div', { class: 'scroll' }, t));
  }

  /* ---------- Vistas ---------- */
  const page = (...kids) => main.replaceChildren(el('div', { class: 'wrap' }, kids));
  const chapterCards = () => el('div', { class: 'cards' }, K.chapters.map(c => {
    const secs = headingList(c).filter(h => h.level === 2 && h.num).length, tabs = c.blocks.filter(b => b.t === 'table').length;
    return el('a', { class: 'card', href: '#' + c.id }, el('span', { class: 'n' }, String(c.num)), el('strong', {}, c.short), el('small', {}, [secs ? `${secs} apartados` : null, tabs ? `${tabs} ${tabs === 1 ? 'tabla' : 'tablas'}` : null].filter(Boolean).join(' · ') || 'Texto del capítulo'));
  }));
  function sectionText(num) {
    for (const c of K.chapters) {
      const i = c.blocks.findIndex(b => b.t === 'h' && b.num === num);
      if (i >= 0) { const p = c.blocks.slice(i + 1).find(b => b.t === 'p' && RAG.blockText(b).length > 80); if (p) return { text: RAG.blockText(p), id: c.blocks[i].id, title: c.blocks[i].text }; }
    }
    return null;
  }
  function home() {
    const s = K.meta.stats, intro = [sectionText('1.1'), sectionText('1.2')].filter(Boolean);
    page(
      el('section', { class: 'hero' },
        el('h1', {}, 'Manual de auditoría externa del sistema de prevención PLA/FT/FPADM'),
        el('p', {}, 'Consulte la metodología, los procedimientos, las tablas y los modelos del manual para la Gestora de Fondos de Inversión.'),
        el('div', { class: 'row' }, el('a', { class: 'btn solid', href: '#' + K.chapters[0].id }, 'Comenzar a leer'), el('button', { class: 'btn', onclick: () => openChat() }, 'Preguntar al asistente'))),
      el('div', { class: 'stats' }, [[s.chapters, 'capítulos'], [s.sections, 'apartados numerados'], [s.wordTables + s.graphicTables, 'tablas'], [K.meta.version, 'versión del documento']].map(([v, l]) => el('div', { class: 'stat' }, el('b', {}, String(v)), el('span', {}, l)))),
      intro.length ? el('section', { class: 'panel' }, intro.map((x, i) => [el(i ? 'h3' : 'h3', {}, x.title), el('p', {}, x.text), el('p', {}, el('a', { href: '#' + x.id }, 'Ir al apartado'))])) : null,
      el('h2', {}, 'Capítulos'), chapterCards());
  }
  function library() {
    page(el('h1', {}, 'Biblioteca digital'), el('p', {}, 'Consulte cada capítulo de forma individual. La estructura reproduce la del documento original.'),
      K.chapters.map(c => el('section', { class: 'panel', style: 'margin-bottom:12px;padding:16px 20px' },
        el('strong', {}, el('a', { href: '#' + c.id }, c.title)),
        el('div', { class: 'subs' }, headingList(c).filter(h => h.level <= 3).map(h => el('div', { style: `margin-left:${(h.level - 2) * 18}px` }, el('a', { href: '#' + h.id }, h.text)))))));
  }
  function tables() {
    const items = [];
    for (const c of K.chapters) {
      let head = c.title, headId = c.id;
      for (const b of c.blocks) {
        if (b.t === 'h') { head = b.text; headId = b.id; }
        if (b.t === 'table') items.push(el('a', { class: 'hit', href: '#b' + b.b }, el('small', {}, `Capítulo ${c.num} · ${head}`), b.rows[0].map(x => x.blocks.map(RAG.blockText).join(' ')).join(' · ').slice(0, 180)));
        if (b.t === 'h' && /carta de encargo|ficha de aceptaci|formato|modelo|c[eé]dula|memorando/i.test(b.text)) items.push(el('a', { class: 'hit', href: '#' + headId }, el('small', {}, `Capítulo ${c.num} · Formulario o modelo`), b.text));
      }
    }
    page(el('h1', {}, 'Tablas y formularios'), el('p', {}, 'Todas las matrices, cédulas, formatos y modelos, en el orden en que aparecen.'), items);
  }
  function chapter(c) {
    const i = K.chapters.indexOf(c), prev = K.chapters[i - 1], next = K.chapters[i + 1];
    page(el('p', { class: 'crumb' }, el('a', { href: '#biblioteca' }, 'Biblioteca'), ` › Capítulo ${c.num}`),
      el('article', { class: 'panel' }, el('h1', {}, c.title), c.blocks.map(b => block(b))),
      el('div', { class: 'pager' }, prev ? el('a', { href: '#' + prev.id }, '← ' + prev.title) : el('span'), next ? el('a', { href: '#' + next.id }, next.title + ' →') : null));
  }

  /* ---------- Buscador ---------- */
  const fold = s => [...s].map(ch => ch.normalize('NFD')[0].toLowerCase()[0]).join('');
  function highlight(text, words) {
    const f = fold(text), marks = [];
    for (const w of words) for (let i = f.indexOf(w); i >= 0; i = f.indexOf(w, i + w.length)) marks.push([i, i + w.length]);
    marks.sort((a, b) => a[0] - b[0]);
    const chars = [...text], out = []; let pos = 0;
    for (const [a, b] of marks) { if (a < pos) continue; out.push(chars.slice(pos, a).join(''), el('mark', {}, chars.slice(a, b).join(''))); pos = b; }
    out.push(chars.slice(pos).join(''));
    return out;
  }
  function searchView(query) {
    const words = fold(query).split(/\s+/).filter(w => w.length > 1);
    const results = [];
    if (words.length) for (const c of K.chapters) {
      let head = c.title;
      for (const b of c.blocks) {
        if (b.t === 'h') head = b.text;
        if (b.t === 'img') continue;
        const text = RAG.blockText(b).replace(/\s+/g, ' '), f = fold(text), hay = f + ' ' + fold(head);
        if (!words.every(w => hay.includes(w)) || !words.some(w => f.includes(w))) continue;
        const score = (f.includes(words.join(' ')) ? 10 : 0) + (b.t === 'h' ? 5 : 0) + words.filter(w => f.includes(w)).length;
        results.push({ c, b, head, text, f, score });
      }
    }
    results.sort((a, b) => b.score - a.score);
    page(el('h1', {}, 'Resultados de búsqueda'),
      el('p', {}, words.length ? `${results.length} coincidencias para «${query}»${results.length > 100 ? ' (se muestran las 100 primeras)' : ''}.` : 'Escriba al menos dos caracteres.'),
      !results.length && words.length ? el('p', {}, 'No hay coincidencias con todas las palabras. Pruebe con menos términos o consulte al asistente.') : null,
      results.slice(0, 100).map(r => {
        const at = Math.max(0, Math.min(...words.map(w => r.f.indexOf(w)).filter(i => i >= 0)) - 90);
        const snip = (at ? '…' : '') + [...r.text].slice(at, at + 260).join('') + (r.text.length > at + 260 ? '…' : '');
        return el('a', { class: 'hit', href: '#b' + r.b.b }, el('small', {}, `Capítulo ${r.c.num} · ${r.head}`), highlight(snip, words));
      }));
    main.scrollTop = 0;
  }
  let searchTimer;
  const q = $('#q');
  const runSearch = () => { clearTimeout(searchTimer); if (q.value.trim().length > 1) { searching = true; searchView(q.value.trim()); } else if (searching) { searching = false; route(); } };
  let searching = false;
  q.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 220); });
  $('#searchForm').onsubmit = e => { e.preventDefault(); runSearch(); };
  main.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#"]');
    if (a && searching) { searching = false; if (a.getAttribute('href') === location.hash) route(); }
  });

  /* ---------- Documento y versiones ---------- */
  function documentView() {
    const m = K.meta;
    const box = el('section', { class: 'panel' }, el('h1', {}, 'Documento y versiones'),
      el('p', {}, `Archivo activo: ${m.fileName}\nVersión: ${m.version}\nProcesado: ${new Date(m.processedAt).toLocaleString('es')}`),
      el('p', {}, `Contenido: ${m.stats.chapters} capítulos, ${m.stats.sections} apartados numerados, ${m.stats.wordTables} tablas de Word y ${m.stats.graphicTables} tablas reconstruidas desde gráficos.`),
      el('div', { class: 'notice' }, el('strong', {}, 'Contenido no incluido'), el('ul', {}, (m.omitted.length ? m.omitted : ['Ninguno.']).map(x => el('li', {}, x)))),
      el('div', { class: 'notice' }, el('strong', {}, 'Observaciones para revisar en el Word (no se modificó el texto)'), el('ul', {}, (m.warnings.length ? m.warnings : ['Sin observaciones.']).map(x => el('li', {}, x)))),
      el('h2', {}, 'Actualizar el documento de conocimiento'));
    if (isStatic) box.append(el('p', {}, 'Esta es la versión de demostración: su contenido es fijo. La carga de nuevas versiones está disponible en la aplicación con servidor.'));
    else if (!status.admin) box.append(el('p', {}, 'La administración está desactivada. Defina ADMIN_TOKEN en el archivo .env del servidor y reinícielo.'));
    else {
      const token = el('input', { type: 'password', class: 'field', id: 'token', autocomplete: 'current-password' });
      const file = el('input', { type: 'file', class: 'field', id: 'file', accept: '.docx' });
      const out = el('div', { 'aria-live': 'polite' }), list = el('div');
      const call = async (url, opts = {}) => {
        const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), 'x-admin-token': token.value } });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudo completar la operación.');
        return data;
      };
      const reload = async () => { const r = await fetch('/api/knowledge'); K = await r.json(); index = RAG.buildIndex(K); mapAnchors(); buildSide(); };
      const showVersions = async () => {
        const { versions } = await call('/api/admin/versions');
        list.replaceChildren(el('h3', {}, 'Versiones guardadas'), ...versions.map(v => el('p', { class: 'row' },
          `${v.version} · ${v.fileName} · ${new Date(v.processedAt).toLocaleString('es')} `,
          v.active ? el('strong', {}, 'Activa') : el('button', { onclick: guard(async () => { await call('/api/admin/activate?version=' + v.version, { method: 'POST' }); await reload(); await showVersions(); out.textContent = 'Versión restaurada.'; }) }, 'Activar'))));
      };
      const guard = fn => async () => { out.textContent = 'Procesando…'; try { await fn(); } catch (e) { out.textContent = e.message; } };
      box.append(el('label', { for: 'token' }, 'Clave de administrador'), token, el('label', { for: 'file' }, 'Nueva versión del manual (.docx)'), file,
        el('div', { class: 'row' },
          el('button', { class: 'primary', onclick: guard(async () => {
            const f = file.files[0];
            if (!f) throw new Error('Seleccione un archivo .docx.');
            const r = await call('/api/admin/upload?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: f });
            await reload(); await showVersions();
            out.replaceChildren(el('div', { class: 'notice' }, el('strong', {}, `Versión ${r.meta.version} activada: ${r.meta.stats.chapters} capítulos, ${r.fragments} fragmentos.`), el('ul', {}, [...r.meta.omitted, ...r.meta.warnings].map(x => el('li', {}, x)))));
          }) }, 'Procesar y activar'),
          el('button', { onclick: guard(async () => { await showVersions(); out.textContent = ''; }) }, 'Ver versiones')),
        out, list);
    }
    page(box);
  }

  /* ---------- Rutas ---------- */
  function route() {
    searching = false;
    const id = decodeURIComponent(location.hash.slice(1)) || 'inicio';
    if (id === 'inicio') home(); else if (id === 'biblioteca') library(); else if (id === 'tablas') tables(); else if (id === 'documento') documentView();
    else {
      const c = anchors.get(id);
      if (!c) home();
      else {
        chapter(c);
        if (id !== c.id) {
          const target = document.getElementById(id);
          if (target) { target.scrollIntoView(); const f = target.closest('h2,h3,h4,h5') || target; f.classList.add('flash'); markSide(anchors.has(id) && id[0] !== 'b' ? id : c.id); return; }
        }
      }
    }
    main.scrollTop = 0; markSide(id);
  }
  window.addEventListener('hashchange', () => { q.value = ''; if (window.innerWidth <= 1150 && !chatBox.hidden) chatBox.hidden = true; route(); });

  /* ---------- Asistente ---------- */
  let history = [], busy = false, controller = null, sample = null;
  const sampleReady = isStatic && window.claude?.use ? window.claude.use('sample').catch(() => null) : Promise.resolve(null);
  const modeLabel = () => $('#chatMode').textContent = (isStatic ? sample : status.assistant) ? 'Responde con Claude a partir del manual' : 'Modo consulta: muestra fragmentos del manual';
  sampleReady.then(s => { sample = s; modeLabel(); });
  modeLabel();

  const SUGGEST = ['¿Cuáles son los objetivos de la auditoría externa?', '¿Qué hago si no puedo acceder a información reservada?', '¿Cómo se estructura un hallazgo (condición, criterio, causa y efecto)?', '¿Cómo puede usarse la inteligencia artificial en la auditoría?'];
  function welcome() {
    log.replaceChildren(el('div', { class: 'bubble' }, 'Puedo explicarle procedimientos del manual e indicar el capítulo y apartado de origen. Si algo no está contemplado, se lo diré.'),
      ...SUGGEST.map(s => el('button', { class: 'suggest', onclick: () => ask(s) }, s)));
  }
  function openChat() { chatBox.hidden = false; setMenu(false); $('#msg').focus({ preventScroll: true }); }
  $('#chatBtn').onclick = () => chatBox.hidden ? openChat() : chatBox.hidden = true;
  $('#chatClose').onclick = () => chatBox.hidden = true;
  $('#chatWide').onclick = () => chatBox.classList.toggle('wide');
  $('#chatNew').onclick = () => { controller?.abort(); history = []; welcome(); };

  // Formato seguro de la respuesta: siempre mediante nodos de texto.
  function inline(text, sources) {
    return text.split(/(\*\*[^*]+\*\*|\[F\d+(?:\s*[,;]\s*F\d+)*\])/g).flatMap(part => {
      if (/^\*\*.*\*\*$/.test(part)) return [el('strong', {}, inline(part.slice(2, -2), sources))];
      if (/^\[F\d/.test(part)) return part.match(/F\d+/g).map(ref => {
        const s = sources.find(x => x.ref === ref);
        return s ? el('a', { class: 'ref', href: '#b' + s.blockId, title: `${s.chapter} — ${s.section}` }, ref) : ref;
      });
      return [part];
    });
  }
  function markdown(text, sources) {
    const root = el('div'); let box = root, list = null;
    for (const line of text.split('\n')) {
      const h = line.match(/^#{1,4}\s+(.*)/), li = line.match(/^(\s*)([-*•]|\d+[.)])\s+(.*)/);
      if (h) { list = null; box = /explicaci[oó]n general/i.test(h[1]) ? root.appendChild(el('div', { class: 'general' })) : root; box.append(el('h4', {}, inline(h[1], sources))); }
      else if (li) {
        const tag = /\d/.test(li[2]) ? 'ol' : 'ul';
        if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag, tag === 'ol' ? { start: parseInt(li[2], 10) } : {}); box.append(list); }
        list.append(el('li', li[1].length > 1 ? { style: 'margin-left:16px' } : {}, inline(li[3], sources)));
      } else if (line.trim()) { list = null; box.append(el('p', {}, inline(line, sources))); }
    }
    return root;
  }
  function sourcesBox(sources, used, open) {
    const shown = used.length ? sources.filter(s => used.includes(s.ref)) : sources;
    if (!shown.length) return null;
    return el('details', { class: 'src', open }, el('summary', {}, used.length ? `Apartados citados (${shown.length})` : `Apartados recuperados (${shown.length})`),
      shown.map(s => el('a', { href: '#b' + s.blockId }, `${s.ref} · ${s.chapter} — ${s.section}`)));
  }
  function extracts(sources) {
    if (!sources.length) return [el('p', {}, el('strong', {}, 'No encontré en el manual contenido relacionado con su pregunta.')), el('p', {}, 'Pruebe con otras palabras o revise el índice.')];
    return [el('p', {}, 'Estos son los fragmentos del manual más relacionados. No son una respuesta elaborada: compruebe si contestan su pregunta.'),
      ...sources.slice(0, 4).map(s => el('div', { class: 'general' }, el('a', { href: '#b' + s.blockId }, `${s.chapter} — ${s.section}`), el('p', {}, s.excerpt)))];
  }
  const SAMPLE_ERRORS = { rate_limited: 'Se alcanzó el límite de uso. Intente de nuevo más tarde.', session_expired: 'Su sesión expiró. Vuelva a iniciar sesión.', refused: 'El asistente no pudo responder a esta consulta.', not_granted: 'No se autorizó el uso de Claude en esta página.' };

  async function answerStatic(onSources, onText, signal) {
    const found = RAG.retrieve(index, history, 12), sources = RAG.sourceList(found, history[history.length - 1].content);
    onSources(sources);
    sample = await sampleReady;
    if (!sample) return { fallback: true };
    const turns = history.slice(-9);
    while (turns[0].role !== 'user') turns.shift();
    const last = turns.pop();
    const input = [{ role: 'user', content: `${RAG.RULES}\n\nÍNDICE DEL MANUAL (solo orientación)\n${RAG.outline(K)}` }, ...turns, { role: 'user', content: `${RAG.buildContext(found, K.meta)}\n\nPREGUNTA: ${last.content}` }];
    try {
      const r = await sample(input, { cache: false, signal, onText: ({ text }) => onText(text) });
      return { text: r.text, truncated: r.truncated };
    } catch (e) {
      if (['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled'].includes(e.code)) return { fallback: true };
      throw new Error(SAMPLE_ERRORS[e.code] || 'No fue posible obtener respuesta en este momento.');
    }
  }
  async function answerServer(onSources, onText, signal) {
    const r = await fetch('/api/chat', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: history.slice(-9) }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'El servidor no pudo atender la consulta.');
    const reader = r.body.getReader(), dec = new TextDecoder();
    let pending = '', text = '', result = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += dec.decode(value, { stream: true });
      const lines = pending.split('\n'); pending = lines.pop();
      for (const line of lines.filter(Boolean)) {
        const ev = JSON.parse(line);
        if (ev.type === 'sources') onSources(ev.sources);
        else if (ev.type === 'delta') onText(text += ev.text);
        else if (ev.type === 'fallback') result = { fallback: true };
        else if (ev.type === 'done') result = { text, truncated: ev.truncated };
        else if (ev.type === 'error') throw new Error(ev.error);
      }
    }
    if (!result) throw new Error('La respuesta se interrumpió.');
    return result;
  }
  async function ask(question) {
    if (busy || !question.trim()) return;
    busy = true; controller = new AbortController();
    const send = $('#sendBtn'); send.textContent = 'Detener';
    log.querySelectorAll('.suggest').forEach(n => n.remove());
    history.push({ role: 'user', content: question.trim() });
    const bubble = el('div', { class: 'bubble' }, 'Consultando el manual…');
    const userBubble = el('div', { class: 'bubble user' }, question.trim());
    log.append(userBubble, bubble); log.scrollTop = log.scrollHeight;
    const mine = history;
    let sources = [], partial = '';
    const onText = t => { partial = t; const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 90; bubble.replaceChildren(markdown(t, sources)); if (stick) log.scrollTop = log.scrollHeight; };
    try {
      const r = await (isStatic ? answerStatic : answerServer)(s => sources = s, onText, controller.signal);
      if (r.fallback) { bubble.replaceChildren(...extracts(sources)); mine.pop(); }
      else {
        const used = [...new Set((r.text.match(/\[F\d+[^\]]*\]/g) || []).join(' ').match(/F\d+/g) || [])];
        bubble.replaceChildren(markdown(r.text, sources));
        if (r.truncated) bubble.append(el('p', {}, el('em', {}, 'La respuesta quedó incompleta por su extensión. Pida la continuación o acote la pregunta.')));
        const box = sourcesBox(sources, used, false); if (box) bubble.append(box);
        mine.push({ role: 'assistant', content: r.text });
      }
    } catch (e) {
      const stopped = controller.signal.aborted;
      bubble.replaceChildren(partial ? markdown(partial, sources) : '', el('p', {}, el('em', {}, stopped ? 'Consulta detenida.' : e.message + ' La respuesta anterior, si aparece, está incompleta.')));
      mine.pop();
    }
    busy = false; send.textContent = 'Enviar';
    userBubble.scrollIntoView({ block: 'nearest' });
  }
  $('#chatForm').onsubmit = e => { e.preventDefault(); if (busy) return controller.abort(); const v = $('#msg').value; $('#msg').value = ''; ask(v); };
  $('#msg').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) $('#chatForm').requestSubmit(); } });

  buildSide(); welcome(); route();
})();
