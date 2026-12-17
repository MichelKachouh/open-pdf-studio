import * as pdfjs from './vendor/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
const { PDFDocument, StandardFonts, rgb, degrees, PDFString } = window.PDFLib;

const $ = (s) => document.querySelector(s);
const BASE = new URL('./', import.meta.url).href;
const S = {
  bytes: null, name: '', path: null, doc: null, pages: [], scale: 1.25,
  tool: 'select', anns: {}, sel: null, selPages: new Set(), cur: 0,
  hist: [], hi: -1, dirty: false, nextId: 1, search: { hits: [], i: -1 },
};
const P = () => ({
  c: $('#propColor').value, fill: $('#propFillOn').checked ? $('#propFill').value : null,
  sw: +$('#propWidth').value, size: +$('#propSize').value,
});
const DRAW = new Set(['edit', 'text', 'note', 'ink', 'rect', 'ell', 'line', 'arrow', 'redact', 'img']);
const MARKUP = new Set(['hl', 'ul', 'st']);

/* ---------- helpers ---------- */
function toast(msg, ms = 2500) {
  const t = $('#toast'); t.hidden = false; t.textContent = msg;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}
const hex = (h) => { const n = parseInt(h.slice(1), 16); return rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
const clone = (o) => structuredClone(o);
let measureFont;
async function initFont() { const d = await PDFDocument.create(); measureFont = await d.embedFont(StandardFonts.Helvetica); }
function safe(str) {
  let out = '';
  for (const ch of str) { try { measureFont.widthOfTextAtSize(ch, 10); out += ch; } catch { out += ch === '\t' ? '  ' : '?'; } }
  return out;
}
function wrap(text, size, width) {
  const lines = [];
  for (const para of safe(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const t = line + word;
      if (line && measureFont.widthOfTextAtSize(t.trimEnd(), size) > width - 4) { lines.push(line.trimEnd()); line = word.trimStart(); } else line = t;
    }
    lines.push(line);
  }
  return lines;
}
function setDirty(v) { S.dirty = v; window.api?.setDirty(v); document.title = (v ? '• ' : '') + (S.name || 'Open PDF Studio'); }

/* ---------- loading / rendering ---------- */
// Everything that swaps the document runs through one queue, so two quick actions
// (e.g. double Ctrl+Z) can never interleave and append pages twice.
let queue = Promise.resolve();
const serial = (fn) => { const run = queue.then(fn); queue = run.catch(() => {}); return run; };
const load = (bytes, opts) => serial(() => loadNow(bytes, opts));
async function loadNow(bytes, { name, path, resetHist } = {}) {
  // Parse first: a corrupt file must throw before any current state is touched.
  const doc = await pdfjs.getDocument({
    data: bytes.slice(), cMapUrl: BASE + 'vendor/cmaps/', cMapPacked: true,
    standardFontDataUrl: BASE + 'vendor/standard_fonts/',
  }).promise;
  if (S.doc) { try { await S.doc.destroy(); } catch {} }
  S.bytes = bytes; S.doc = doc;
  if (name !== undefined) { S.name = name; S.path = path || null; $('#docName').textContent = name; }
  S.pages = []; S.sel = null; S.selPages = new Set([Math.min(S.cur, S.doc.numPages - 1)]);
  $('#pages').innerHTML = ''; $('#thumbs').innerHTML = '';
  $('#empty').hidden = true;
  $('#pageTotal').textContent = '/ ' + S.doc.numPages;
  for (let i = 0; i < S.doc.numPages; i++) {
    const page = await S.doc.getPage(i + 1);
    const vp = page.getViewport({ scale: 1 });
    const div = document.createElement('div'); div.className = 'page'; div.dataset.i = i;
    const canvas = document.createElement('canvas'); canvas.className = 'pdf';
    const text = document.createElement('div'); text.className = 'textLayer';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'ann');
    svg.setAttribute('viewBox', `0 0 ${vp.width} ${vp.height}`);
    div.append(canvas, text, svg); $('#pages').append(div);
    const th = document.createElement('div'); th.className = 'thumb'; th.dataset.i = i; th.draggable = true;
    th.innerHTML = `<canvas></canvas><span>${i + 1}</span>`; $('#thumbs').append(th);
    S.pages.push({ page, vp, div, canvas, text, svg, th, task: null, rendered: 0 });
  }
  layout(); observe(); redrawAll(); markThumbs();
  if (resetHist) { S.hist = []; S.hi = -1; S.anns = {}; pushHist(); setDirty(false); }
  updateButtons();
}
function layout() {
  for (const p of S.pages) {
    p.div.style.width = p.vp.width * S.scale + 'px'; p.div.style.height = p.vp.height * S.scale + 'px';
    p.svg.style.width = p.div.style.width; p.svg.style.height = p.div.style.height;
    p.div.style.setProperty('--scale-factor', S.scale); p.div.style.setProperty('--total-scale-factor', S.scale);
  }
  $('#zoomLabel').textContent = Math.round(S.scale * 100) + '%';
}
let io, tio;
function observe() {
  io?.disconnect(); tio?.disconnect();
  io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) renderPage(+e.target.dataset.i); }), { root: $('#viewer'), rootMargin: '600px' });
  tio = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) renderThumb(+e.target.dataset.i); }), { root: $('#thumbs'), rootMargin: '300px' });
  S.pages.forEach((p) => { p.rendered = 0; io.observe(p.div); tio.observe(p.th); });
}
async function renderPage(i) {
  const p = S.pages[i]; if (!p || p.rendered === S.scale) return;
  p.rendered = S.scale; p.task?.cancel();
  const vp = p.page.getViewport({ scale: S.scale }), dpr = window.devicePixelRatio || 1;
  const c = document.createElement('canvas'); c.width = vp.width * dpr; c.height = vp.height * dpr;
  p.task = p.page.render({ canvasContext: c.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
  try { await p.task.promise; } catch { return; }
  p.canvas.width = c.width; p.canvas.height = c.height; p.canvas.getContext('2d').drawImage(c, 0, 0);
  p.text.innerHTML = '';
  try { await new pdfjs.TextLayer({ textContentSource: p.page.streamTextContent(), container: p.text, viewport: vp }).render(); } catch {}
  if (S.search.hits.length) paintSearch();
}
async function renderThumb(i) {
  const p = S.pages[i]; if (!p || p.th.dataset.done) return; p.th.dataset.done = 1;
  const vp0 = p.page.getViewport({ scale: 1 }), s = 120 / vp0.width, vp = p.page.getViewport({ scale: s });
  const c = p.th.querySelector('canvas'); c.width = vp.width; c.height = vp.height;
  await p.page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
}
function markThumbs() { S.pages.forEach((p, i) => p.th.classList.toggle('sel', S.selPages.has(i))); }
function setZoom(s) {
  S.scale = Math.min(5, Math.max(0.25, s));
  const v = $('#viewer'), ratio = v.scrollTop / (v.scrollHeight || 1);
  layout(); S.pages.forEach((p) => (p.rendered = 0)); observe(); redrawAll(); v.scrollTop = ratio * v.scrollHeight;
}
function fitWidth() { if (S.pages.length) setZoom(($('#viewer').clientWidth - 60) / S.pages[0].vp.width); }

/* ---------- annotations: model, drawing ---------- */
const NS = 'http://www.w3.org/2000/svg';
const el = (n, a = {}, parent) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); parent?.append(e); return e; };
function list(i) { return (S.anns[i] ||= []); }
function add(i, a) { a.id = S.nextId++; list(i).push(a); S.sel = { i, id: a.id }; return a; }
function find(sel) { return sel && (S.anns[sel.i] || []).find((a) => a.id === sel.id); }
function bbox(a) {
  switch (a.t) {
    case 'hl': case 'ul': case 'st': {
      const xs = a.rects.flatMap((r) => [r[0], r[0] + r[2]]), ys = a.rects.flatMap((r) => [r[1], r[1] + r[3]]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    }
    case 'line': case 'arrow': return [Math.min(a.x1, a.x2), Math.min(a.y1, a.y2), Math.abs(a.x2 - a.x1), Math.abs(a.y2 - a.y1)];
    case 'ink': { const xs = a.pts.map((p) => p[0]), ys = a.pts.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]; }
    case 'note': return [a.x, a.y, 20, 20];
    default: return [a.x, a.y, a.w, a.h];
  }
}
function move(a, dx, dy) {
  if (a.rects) a.rects.forEach((r) => { r[0] += dx; r[1] += dy; });
  else if (a.pts) a.pts.forEach((p) => { p[0] += dx; p[1] += dy; });
  else if (a.t === 'line' || a.t === 'arrow') { a.x1 += dx; a.x2 += dx; a.y1 += dy; a.y2 += dy; }
  else { a.x += dx; a.y += dy; }
}
// Invisible, easy-to-hit target over thin marks (underline/strike) so they can be selected.
const hit = (g, r) => el('rect', { x: r[0], y: r[1], width: r[2], height: r[3], fill: 'transparent' }, g);
function redrawAll() { S.pages.forEach((_, i) => drawAnns(i)); }
function drawAnns(i) {
  const p = S.pages[i]; if (!p) return;
  const svg = p.svg; svg.innerHTML = '';
  for (const a of S.anns[i] || []) {
    if (a.editing) continue;
    const g = el('g', { 'data-id': a.id }, svg);
    switch (a.t) {
      case 'hl': a.rects.forEach((r) => el('rect', { x: r[0], y: r[1], width: r[2], height: r[3], fill: a.c, opacity: 0.4, style: 'mix-blend-mode:multiply' }, g)); break;
      case 'ul': a.rects.forEach((r) => { el('line', { x1: r[0], y1: r[1] + r[3], x2: r[0] + r[2], y2: r[1] + r[3], stroke: a.c, 'stroke-width': 1.2 }, g); hit(g, r); }); break;
      case 'st': a.rects.forEach((r) => { el('line', { x1: r[0], y1: r[1] + r[3] / 2, x2: r[0] + r[2], y2: r[1] + r[3] / 2, stroke: a.c, 'stroke-width': 1.2 }, g); hit(g, r); }); break;
      case 'rect': el('rect', { x: a.x, y: a.y, width: a.w, height: a.h, fill: a.fill || 'none', stroke: a.c, 'stroke-width': a.sw, 'pointer-events': 'all' }, g); break;
      case 'ell': el('ellipse', { cx: a.x + a.w / 2, cy: a.y + a.h / 2, rx: a.w / 2, ry: a.h / 2, fill: a.fill || 'none', stroke: a.c, 'stroke-width': a.sw }, g); break;
      case 'line': case 'arrow': {
        el('line', { x1: a.x1, y1: a.y1, x2: a.x2, y2: a.y2, stroke: a.c, 'stroke-width': a.sw, 'stroke-linecap': 'round' }, g);
        if (a.t === 'arrow') for (const [h1, h2] of arrowHead(a)) el('line', { x1: a.x2, y1: a.y2, x2: h1, y2: h2, stroke: a.c, 'stroke-width': a.sw, 'stroke-linecap': 'round' }, g);
        el('line', { x1: a.x1, y1: a.y1, x2: a.x2, y2: a.y2, stroke: 'transparent', 'stroke-width': Math.max(a.sw, 10), 'stroke-linecap': 'round' }, g);
        break;
      }
      case 'ink': { const pts = a.pts.map((q) => q.join(',')).join(' '); el('polyline', { points: pts, fill: 'none', stroke: a.c, 'stroke-width': a.sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g); el('polyline', { points: pts, fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(a.sw, 10), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g); break; }
      case 'text': {
        if (a.bg) el('rect', { x: a.x, y: a.y, width: a.w, height: a.h, fill: a.bg }, g);
        wrap(a.text, a.size, a.w).forEach((ln, k) => { const t = el('text', { x: a.x + 2, y: a.y + a.size * 0.95 + k * a.size * 1.2, 'font-size': a.size, 'font-family': 'Helvetica,Arial,sans-serif', fill: a.c, 'xml:space': 'preserve' }, g); t.textContent = ln; });
        el('rect', { x: a.x, y: a.y, width: a.w, height: a.h, fill: 'transparent' }, g);
        break;
      }
      case 'note': el('rect', { x: a.x, y: a.y, width: 20, height: 20, rx: 3, fill: '#fde047', stroke: '#a16207' }, g); el('path', { d: `M${a.x + 4} ${a.y + 7}h12M${a.x + 4} ${a.y + 11}h12M${a.x + 4} ${a.y + 15}h7`, stroke: '#713f12', 'stroke-width': 1.2 }, g); el('title', {}, g).textContent = a.text; break;
      case 'img': el('image', { x: a.x, y: a.y, width: a.w, height: a.h, href: a.data, preserveAspectRatio: 'none' }, g); break;
      case 'redact': el('rect', { x: a.x, y: a.y, width: a.w, height: a.h, fill: '#000', opacity: 0.85 }, g); break;
    }
  }
  const a = S.sel && S.sel.i === i && find(S.sel);
  if (a && !a.editing) {
    const [x, y, w, h] = bbox(a);
    el('rect', { class: 'selbox', x: x - 2, y: y - 2, width: w + 4, height: h + 4 }, svg);
    const hp = a.t === 'line' || a.t === 'arrow' ? [a.x2, a.y2] : 'w' in a && a.t !== 'note' ? [a.x + a.w, a.y + a.h] : null;
    if (hp) { const hd = el('circle', { class: 'handle', cx: hp[0], cy: hp[1], r: 5 / S.scale * 1.2, 'data-handle': 1, style: 'pointer-events:auto' }, svg); hd.setAttribute('r', 6 / S.scale); }
  }
}
function arrowHead(a) {
  const ang = Math.atan2(a.y2 - a.y1, a.x2 - a.x1), L = 8 + a.sw * 2;
  return [-0.45, 0.45].map((d) => [a.x2 - L * Math.cos(ang + d), a.y2 - L * Math.sin(ang + d)]);
}

/* ---------- history ---------- */
function snap() { return { bytes: S.bytes, anns: clone(S.anns) }; }
function pushHist() { S.hist = S.hist.slice(0, S.hi + 1); S.hist.push(snap()); S.hi = S.hist.length - 1; if (S.hist.length > 80) { S.hist.shift(); S.hi--; } updateButtons(); }
function changed() { pushHist(); setDirty(true); }
async function restore(s) {
  S.anns = clone(s.anns); S.sel = null;
  if (s.bytes !== S.bytes) await loadNow(s.bytes); else redrawAll();
}
const undo = () => serial(async () => { if (S.hi > 0) { S.hi--; await restore(S.hist[S.hi]); setDirty(true); updateButtons(); } });
const redo = () => serial(async () => { if (S.hi < S.hist.length - 1) { S.hi++; await restore(S.hist[S.hi]); setDirty(true); updateButtons(); } });
$('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo;
function updateButtons() { $('#btnUndo').disabled = S.hi <= 0; $('#btnRedo').disabled = S.hi >= S.hist.length - 1; }

/* ---------- pointer interaction ---------- */
function ptr(e, p) { const r = p.svg.getBoundingClientRect(); return [(e.clientX - r.left) / S.scale, (e.clientY - r.top) / S.scale]; }
let drag = null;
$('#pages').addEventListener('pointerdown', (e) => {
  const pageEl = e.target.closest('.page'); if (!pageEl) return;
  const i = +pageEl.dataset.i, p = S.pages[i];
  S.cur = i; $('#pageNum').value = i + 1;
  if (e.target.closest('textarea')) return;
  // preventDefault below stops the browser from blurring an open text box, so commit it explicitly.
  if (document.activeElement?.matches?.('textarea.inl')) document.activeElement.blur();
  if (S.tool === 'select') {
    const hd = e.target.closest('[data-handle]'), g = e.target.closest('[data-id]');
    if (hd && S.sel) { drag = { mode: 'resize', i, a: find(S.sel), pt: ptr(e, p) }; p.svg.setPointerCapture(e.pointerId); e.preventDefault(); return; }
    if (g) {
      S.sel = { i, id: +g.dataset.id }; const a = find(S.sel);
      drag = { mode: 'move', i, a, pt: ptr(e, p), moved: false }; p.svg.setPointerCapture(e.pointerId); redrawAll(); e.preventDefault(); return;
    }
    if (S.sel) { S.sel = null; redrawAll(); }
    return;
  }
  if (!DRAW.has(S.tool)) return;
  e.preventDefault(); const [x, y] = ptr(e, p), pr = P(); p.svg.setPointerCapture(e.pointerId);
  if (S.tool === 'text') { const a = add(i, { t: 'text', x, y, w: 200, h: pr.size * 1.5, text: '', size: pr.size, c: pr.c }); editText(i, a, true); return; }
  if (S.tool === 'note') { const a = add(i, { t: 'note', x, y, text: '' }); promptNote(i, a, true); return; }
  if (S.tool === 'edit') { editExisting(i, x, y); return; }
  if (S.tool === 'img') { drag = { mode: 'create', i, start: [x, y], a: add(i, { t: 'img', x, y, w: 1, h: 1, data: S.pendingImg.data }), ratio: S.pendingImg.ratio }; return; }
  const base = { ink: { t: 'ink', pts: [[x, y]], c: pr.c, sw: pr.sw }, rect: { t: 'rect', x, y, w: 0, h: 0, c: pr.c, sw: pr.sw, fill: pr.fill }, ell: { t: 'ell', x, y, w: 0, h: 0, c: pr.c, sw: pr.sw, fill: pr.fill },
    line: { t: 'line', x1: x, y1: y, x2: x, y2: y, c: pr.c, sw: pr.sw }, arrow: { t: 'arrow', x1: x, y1: y, x2: x, y2: y, c: pr.c, sw: pr.sw }, redact: { t: 'redact', x, y, w: 0, h: 0 } }[S.tool];
  drag = { mode: 'create', i, start: [x, y], a: add(i, base) };
});
$('#pages').addEventListener('pointermove', (e) => {
  if (!drag) return; const p = S.pages[drag.i], [x, y] = ptr(e, p), a = drag.a;
  if (drag.mode === 'move') { move(a, x - drag.pt[0], y - drag.pt[1]); drag.pt = [x, y]; drag.moved = true; }
  else if (drag.mode === 'resize') { if (a.t === 'line' || a.t === 'arrow') { a.x2 = x; a.y2 = y; } else { a.w = Math.max(8, x - a.x); a.h = Math.max(8, y - a.y); } }
  else if (a.t === 'ink') a.pts.push([x, y]);
  else if (a.t === 'line' || a.t === 'arrow') { a.x2 = x; a.y2 = y; }
  else {
    const [sx, sy] = drag.start; let w = x - sx, h = y - sy;
    if (drag.ratio && a.t === 'img') h = Math.sign(h || 1) * Math.abs(w) / drag.ratio;
    a.x = Math.min(sx, sx + w); a.y = Math.min(sy, sy + h); a.w = Math.abs(w); a.h = Math.abs(h);
  }
  drawAnns(drag.i);
});
window.addEventListener('pointerup', () => {
  if (!drag) return; const d = drag; drag = null; const a = d.a;
  if (d.mode === 'create') {
    const tiny = (a.w !== undefined && a.w < 3 && a.h < 3) || (a.pts && a.pts.length < 2) || ((a.t === 'line' || a.t === 'arrow') && Math.hypot(a.x2 - a.x1, a.y2 - a.y1) < 3);
    if (a.t === 'img' && tiny) { const w = Math.min(200, S.pendingImg.w); a.w = w; a.h = w / S.pendingImg.ratio; }
    else if (tiny) { S.anns[d.i] = list(d.i).filter((q) => q !== a); S.sel = null; drawAnns(d.i); return; }
    if (a.t === 'img') { setTool('select'); }
    drawAnns(d.i); changed();
  } else if (d.mode === 'resize' || d.moved) changed();
});
$('#pages').addEventListener('dblclick', (e) => {
  const g = e.target.closest('[data-id]'); if (!g || S.tool !== 'select') return;
  const i = +e.target.closest('.page').dataset.i, a = list(i).find((q) => q.id === +g.dataset.id);
  if (a?.t === 'text') editText(i, a); else if (a?.t === 'note') promptNote(i, a);
});
function editText(i, a, isNew) {
  const p = S.pages[i]; a.editing = true; drawAnns(i);
  const ta = document.createElement('textarea'); ta.className = 'inl'; ta.value = a.text;
  Object.assign(ta.style, { left: a.x * S.scale + 'px', top: a.y * S.scale + 'px', width: a.w * S.scale + 'px', height: Math.max(a.h, a.size * 1.4) * S.scale + 'px', fontSize: a.size * S.scale + 'px', color: a.c });
  p.div.append(ta); setTimeout(() => ta.focus(), 0);
  let done = false;
  const finish = (cancel) => {
    if (done) return; done = true; a.editing = false; a.text = ta.value; ta.remove();
    if (cancel || !a.text.trim()) S.anns[i] = list(i).filter((q) => q !== a);
    else { const lines = wrap(a.text, a.size, a.w).length; a.h = Math.max(a.h, lines * a.size * 1.2 + 2); changed(); }
    drawAnns(i); if (isNew) setTool('select');
  };
  ta.addEventListener('blur', () => finish(false));
  ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') finish(true); e.stopPropagation(); });
}
function promptNote(i, a, isNew) {
  const p = S.pages[i]; a.editing = true; drawAnns(i);
  const ta = document.createElement('textarea'); ta.className = 'inl'; ta.value = a.text; ta.placeholder = 'Note…';
  Object.assign(ta.style, { left: a.x * S.scale + 'px', top: a.y * S.scale + 'px', width: '200px', height: '80px', fontSize: '13px' });
  p.div.append(ta); setTimeout(() => ta.focus(), 0);
  let done = false;
  ta.addEventListener('blur', () => { if (done) return; done = true; a.editing = false; a.text = ta.value; ta.remove(); if (!a.text.trim()) S.anns[i] = list(i).filter((q) => q !== a); else changed(); drawAnns(i); if (isNew) setTool('select'); });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') ta.blur(); e.stopPropagation(); });
}
async function editExisting(i, x, y) {
  const p = S.pages[i], tc = await p.page.getTextContent();
  for (const it of tc.items) {
    if (!it.str.trim()) continue;
    const t = pdfjs.Util.transform(p.vp.transform, it.transform), size = Math.hypot(t[2], t[3]) || 10;
    const bx = t[4], by = t[5] - size * 0.85, bw = it.width + 2, bh = size * 1.25;
    if (x >= bx - 2 && x <= bx + bw && y >= by && y <= by + bh) {
      const a = add(i, { t: 'text', x: bx - 1, y: by, w: bw + 6, h: bh, text: it.str, size, c: '#000000', bg: '#ffffff' });
      editText(i, a, true); return;
    }
  }
  toast('No text found at that spot');
}

/* ---------- text markup from selection ---------- */
document.addEventListener('mouseup', () => {
  if (!MARKUP.has(S.tool)) return;
  const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
  const range = sel.getRangeAt(0), pr = P(); let any = false;
  S.pages.forEach((p, i) => {
    const pr0 = p.div.getBoundingClientRect(), rects = [];
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 3 || r.height > 70 * S.scale) continue;
      if (r.bottom < pr0.top || r.top > pr0.bottom || r.right < pr0.left || r.left > pr0.right) continue;
      rects.push([(r.left - pr0.left) / S.scale, (r.top - pr0.top) / S.scale, r.width / S.scale, r.height / S.scale]);
    }
    if (rects.length) { any = true; list(i).push({ id: S.nextId++, t: S.tool, rects, c: S.tool === 'hl' ? (pr.c === '#e11d48' ? '#fde047' : pr.c) : pr.c }); drawAnns(i); }
  });
  sel.removeAllRanges(); if (any) changed();
});

/* ---------- tools ---------- */
function setTool(t) {
  S.tool = t; S.sel = null;
  document.body.className = DRAW.has(t) ? 'draw' : MARKUP.has(t) ? 'markup tool-select' : 'tool-select';
  document.querySelectorAll('[data-tool]').forEach((b) => { const on = b.dataset.tool === t; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  redrawAll();
}
document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
document.addEventListener('keydown', (e) => {
  if (!$('#sigModal').hidden) return;
  if (e.target.matches('input,textarea')) return;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (ctrl && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (ctrl && k === 'y') { e.preventDefault(); redo(); }
  else if (ctrl && k === 's') { e.preventDefault(); save(e.shiftKey); }
  else if (ctrl && k === 'o') { e.preventDefault(); openDialog(); }
  else if (ctrl && k === 'p') { e.preventDefault(); printDoc(); }
  else if (ctrl && k === 'f') { e.preventDefault(); $('#searchBox').focus(); }
  else if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); setZoom(S.scale * 1.15); }
  else if (ctrl && k === '-') { e.preventDefault(); setZoom(S.scale / 1.15); }
  else if (!ctrl && (k === 'delete' || k === 'backspace') && S.sel) { S.anns[S.sel.i] = list(S.sel.i).filter((a) => a.id !== S.sel.id); const i = S.sel.i; S.sel = null; drawAnns(i); changed(); }
  else if (!ctrl && k === 'escape') setTool('select');
  else if (!ctrl && !e.altKey) { const m = { v: 'select', h: 'hl', e: 'edit', t: 'text', n: 'note', d: 'ink', r: 'rect', o: 'ell', l: 'line', a: 'arrow' }[k]; if (m) setTool(m); }
});
['propColor', 'propFill', 'propFillOn', 'propWidth', 'propSize'].forEach((id) => $('#' + id).addEventListener('input', () => {
  const a = find(S.sel); if (!a) return; const p = P();
  if ('c' in a) a.c = p.c; if ('sw' in a) a.sw = p.sw; if (a.t === 'text') a.size = p.size; if (a.t === 'rect' || a.t === 'ell') a.fill = p.fill;
  drawAnns(S.sel.i); clearTimeout(S.pt); S.pt = setTimeout(changed, 300);
}));

/* ---------- image + signature ---------- */
$('#btnImage').onclick = () => $('#fileImage').click();
$('#fileImage').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
  armImage(data);
};
function armImage(data) {
  const im = new Image(); im.onload = () => { S.pendingImg = { data, w: im.width, h: im.height, ratio: im.width / im.height }; setTool('img'); toast('Click or drag on a page to place the image'); }; im.src = data;
}
const sc = $('#sigCanvas'), sx = sc.getContext('2d'); let sdraw = false;
sx.lineWidth = 3; sx.lineCap = 'round'; sx.strokeStyle = '#0b1f5c';
const sigModal = $('#sigModal');
function closeSig() { sigModal.hidden = true; $('#btnSign').focus(); }
$('#btnSign').onclick = () => { sx.clearRect(0, 0, sc.width, sc.height); sigModal.hidden = false; $('#sigClear').focus(); };
document.addEventListener('keydown', (e) => {
  if (sigModal.hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); closeSig(); return; }
  if (e.key !== 'Tab') return;
  const f = [...sigModal.querySelectorAll('button')], first = f[0], last = f[f.length - 1];
  const inside = sigModal.contains(document.activeElement);
  if (!inside) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}, true);
$('#sigClear').onclick = () => sx.clearRect(0, 0, sc.width, sc.height);
$('#sigCancel').onclick = closeSig;
$('#sigOk').onclick = () => {
  closeSig();
  const d = sx.getImageData(0, 0, sc.width, sc.height).data; let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
  for (let y = 0; y < sc.height; y++) for (let x = 0; x < sc.width; x++) if (d[(y * sc.width + x) * 4 + 3] > 0) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 <= x0) return;
  const c = document.createElement('canvas'); c.width = x1 - x0 + 8; c.height = y1 - y0 + 8; c.getContext('2d').drawImage(sc, x0 - 4, y0 - 4, c.width, c.height, 0, 0, c.width, c.height);
  armImage(c.toDataURL('image/png'));
};
sc.addEventListener('pointerdown', (e) => { sdraw = true; sc.setPointerCapture(e.pointerId); const r = sc.getBoundingClientRect(); sx.beginPath(); sx.moveTo(e.clientX - r.left, e.clientY - r.top); });
sc.addEventListener('pointermove', (e) => { if (!sdraw) return; const r = sc.getBoundingClientRect(); sx.lineTo(e.clientX - r.left, e.clientY - r.top); sx.stroke(); });
['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => sc.addEventListener(ev, () => (sdraw = false)));

/* ---------- search ---------- */
async function doSearch(q) {
  S.search = { hits: [], i: -1, q };
  document.querySelectorAll('.textLayer span.hit').forEach((s) => s.classList.remove('hit', 'cur'));
  if (!q || !S.doc) { $('#searchInfo').textContent = ''; return; }
  const ql = q.toLowerCase();
  for (let i = 0; i < S.doc.numPages; i++) {
    const tc = await S.pages[i].page.getTextContent(); let n = 0;
    tc.items.forEach((it) => { let k = -1; while ((k = it.str.toLowerCase().indexOf(ql, k + 1)) >= 0) { S.search.hits.push({ i, n: 0 }); n++; } });
  }
  $('#searchInfo').textContent = S.search.hits.length + ' found';
  if (S.search.hits.length) stepSearch(1); paintSearch();
}
function paintSearch() {
  const ql = (S.search.q || '').toLowerCase(); if (!ql) return;
  S.pages.forEach((p) => p.text.querySelectorAll('span').forEach((s) => s.classList.toggle('hit', !!s.textContent && s.textContent.toLowerCase().includes(ql))));
}
function stepSearch(d) {
  const h = S.search.hits; if (!h.length) return; S.search.i = (S.search.i + d + h.length) % h.length;
  const hit = h[S.search.i]; S.pages[hit.i].div.scrollIntoView({ block: 'start' }); $('#searchInfo').textContent = `${S.search.i + 1} / ${h.length}`;
}
let st; $('#searchBox').addEventListener('input', (e) => { clearTimeout(st); st = setTimeout(() => doSearch(e.target.value.trim()), 250); });
$('#searchBox').addEventListener('keydown', (e) => { if (e.key === 'Enter') stepSearch(e.shiftKey ? -1 : 1); });
$('#searchNext').onclick = () => stepSearch(1); $('#searchPrev').onclick = () => stepSearch(-1);

/* ---------- export (bake annotations into a PDF) ---------- */
async function exportBytes() {
  const pdf = await PDFDocument.load(S.bytes, { ignoreEncryption: true });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const redactPages = [];
  for (const [k, arr] of Object.entries(S.anns)) {
    const i = +k; if (!arr.length || i >= pdf.getPageCount()) continue;
    const page = pdf.getPage(i), vp = S.pages[i].vp, rot = vp.rotation || 0;
    const pt = (x, y) => { const [px, py] = vp.convertToPdfPoint(x, y); return { x: px, y: py }; };
    const rc = (x, y, w, h) => { const a = pt(x, y), b = pt(x + w, y + h); return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }; };
    for (const a of arr) {
      if (a.t === 'redact') { if (!redactPages.includes(i)) redactPages.push(i); continue; }
      if (a.t === 'hl') a.rects.forEach((r) => page.drawRectangle({ ...rc(...r), color: hex(a.c), opacity: 0.4 }));
      else if (a.t === 'ul' || a.t === 'st') a.rects.forEach((r) => { const y = a.t === 'ul' ? r[1] + r[3] : r[1] + r[3] / 2; page.drawLine({ start: pt(r[0], y), end: pt(r[0] + r[2], y), thickness: 1.2, color: hex(a.c) }); });
      else if (a.t === 'rect') page.drawRectangle({ ...rc(a.x, a.y, a.w, a.h), borderColor: hex(a.c), borderWidth: a.sw, color: a.fill ? hex(a.fill) : undefined });
      else if (a.t === 'ell') { const r = rc(a.x, a.y, a.w, a.h); page.drawEllipse({ x: r.x + r.width / 2, y: r.y + r.height / 2, xScale: r.width / 2, yScale: r.height / 2, borderColor: hex(a.c), borderWidth: a.sw, color: a.fill ? hex(a.fill) : undefined }); }
      else if (a.t === 'line' || a.t === 'arrow') {
        page.drawLine({ start: pt(a.x1, a.y1), end: pt(a.x2, a.y2), thickness: a.sw, color: hex(a.c), lineCap: 1 });
        if (a.t === 'arrow') for (const [h1, h2] of arrowHead(a)) page.drawLine({ start: pt(a.x2, a.y2), end: pt(h1, h2), thickness: a.sw, color: hex(a.c), lineCap: 1 });
      } else if (a.t === 'ink') for (let n = 1; n < a.pts.length; n++) page.drawLine({ start: pt(...a.pts[n - 1]), end: pt(...a.pts[n]), thickness: a.sw, color: hex(a.c), lineCap: 1 });
      else if (a.t === 'text') {
        if (a.bg) page.drawRectangle({ ...rc(a.x, a.y, a.w, a.h), color: hex(a.bg) });
        wrap(a.text, a.size, a.w).forEach((ln, k) => { if (ln) page.drawText(ln, { ...pt(a.x + 2, a.y + a.size * 0.95 + k * a.size * 1.2), size: a.size, font, color: hex(a.c), rotate: degrees(rot) }); });
      } else if (a.t === 'note') {
        const r = rc(a.x, a.y, 20, 20);
        const ref = pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [r.x, r.y, r.x + r.width, r.y + r.height], Contents: PDFString.of(safe(a.text)), Name: 'Comment', C: [1, 0.88, 0.28], F: 4 }));
        page.node.addAnnot(ref);
      } else if (a.t === 'img') {
        const img = a.data.startsWith('data:image/png') ? await pdf.embedPng(a.data) : await pdf.embedJpg(a.data);
        page.drawImage(img, rc(a.x, a.y, a.w, a.h));
      }
    }
  }
  let out = await pdf.save();
  if (redactPages.length) out = await burnRedactions(out, redactPages);
  return out;
}
// Redaction is destructive on purpose: each redacted page is rasterized with the boxes burned in,
// so the covered text/images no longer exist anywhere in the saved file.
async function burnRedactions(bytes, pages) {
  const src = await pdfjs.getDocument({ data: bytes.slice(), cMapUrl: BASE + 'vendor/cmaps/', cMapPacked: true, standardFontDataUrl: BASE + 'vendor/standard_fonts/' }).promise;
  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true }), Z = 2.5;
  for (const i of pages) {
    const pg = await src.getPage(i + 1), vp = pg.getViewport({ scale: Z }), c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height; const cx = c.getContext('2d');
    await pg.render({ canvasContext: cx, viewport: vp }).promise;
    cx.fillStyle = '#000'; for (const a of S.anns[i]) if (a.t === 'redact') cx.fillRect(a.x * Z, a.y * Z, a.w * Z, a.h * Z);
    const png = await pdf.embedPng(c.toDataURL('image/png')), w = vp.width / Z, h = vp.height / Z;
    pdf.removePage(i); const np = pdf.insertPage(i, [w, h]); np.drawImage(png, { x: 0, y: 0, width: w, height: h });
  }
  return pdf.save();
}

/* ---------- open / save / print ---------- */
async function openBytes(bytes, name, path) {
  if (S.dirty && !confirm('You have unsaved changes. Open another file and discard them?')) return;
  try { S.cur = 0; await load(new Uint8Array(bytes), { name, path, resetHist: true }); fitWidth(); }
  catch (err) { toast('Could not open PDF: ' + err.message, 5000); console.error(err); }
}
async function openDialog() {
  if (window.api) { const r = await window.api.open(); if (r) openBytes(r.bytes, r.name, r.path); } else $('#fileOpen').click();
}
$('#btnOpen').onclick = $('#emptyOpen').onclick = (e) => { e.preventDefault(); openDialog(); };
$('#fileOpen').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openBytes(await f.arrayBuffer(), f.name); };
async function save(as) {
  if (!S.bytes) return;
  try {
    const out = await exportBytes();
    if (window.api) { const p = await window.api.save(out, as ? null : S.path, S.name.replace(/\.pdf$/i, '') + (as || !S.path ? '' : '')); if (!p) return; S.path = p; S.name = p.split(/[\\/]/).pop(); $('#docName').textContent = S.name; }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([out], { type: 'application/pdf' })); a.download = S.name || 'document.pdf'; a.click(); }
    setDirty(false); toast('Saved');
  } catch (err) { toast('Save failed: ' + err.message, 6000); console.error(err); }
}
$('#btnSave').onclick = () => save(false); $('#btnSaveAs').onclick = () => save(true);
async function printDoc() {
  if (!S.bytes) return; toast('Preparing print…');
  const out = await exportBytes(), d = await pdfjs.getDocument({ data: out.slice() }).promise, area = $('#printArea'); area.innerHTML = '';
  for (let i = 1; i <= d.numPages; i++) {
    const pg = await d.getPage(i), vp = pg.getViewport({ scale: 2 }), c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    const im = new Image(); im.src = c.toDataURL('image/jpeg', 0.92); area.append(im); await im.decode();
  }
  window.addEventListener('afterprint', () => (area.innerHTML = ''), { once: true });
  window.print();
}
$('#btnPrint').onclick = printDoc;
window.api?.onOpen((r) => openBytes(r.bytes, r.name, r.path));
document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragover'); });
document.addEventListener('dragleave', () => document.body.classList.remove('dragover'));
document.addEventListener('drop', async (e) => {
  document.body.classList.remove('dragover'); const f = e.dataTransfer?.files?.[0]; if (!f) return; e.preventDefault();
  if (/\.pdf$/i.test(f.name)) openBytes(await f.arrayBuffer(), f.name, f.path || null);
  else if (/^image\/(png|jpeg)$/.test(f.type)) { const fr = new FileReader(); fr.onload = () => armImage(fr.result); fr.readAsDataURL(f); }
});

/* ---------- zoom / nav ---------- */
$('#zoomIn').onclick = () => setZoom(S.scale * 1.15); $('#zoomOut').onclick = () => setZoom(S.scale / 1.15); $('#zoomFit').onclick = fitWidth;
$('#viewer').addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); setZoom(S.scale * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); } }, { passive: false });
$('#pageNum').addEventListener('change', (e) => goPage(+e.target.value - 1));
function goPage(i) { if (!S.pages.length) return; i = Number.isFinite(i) ? Math.max(0, Math.min(S.pages.length - 1, i)) : S.cur; $('#pageNum').value = i + 1; S.pages[i]?.div.scrollIntoView(); S.cur = i; S.selPages = new Set([i]); markThumbs(); }
$('#viewer').addEventListener('scroll', () => {
  const v = $('#viewer'), mid = v.getBoundingClientRect().top + v.clientHeight / 3;
  for (let i = 0; i < S.pages.length; i++) { const r = S.pages[i].div.getBoundingClientRect(); if (r.bottom > mid) { if (S.cur !== i) { S.cur = i; $('#pageNum').value = i + 1; } break; } }
});

/* ---------- page operations ---------- */
// Page operations change the PDF structure, so first bake any pending annotations into the file.
async function pageOp(fn, label) {
  if (!S.bytes) return;
  try {
    const bytes = await exportBytes(), pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const sel = [...S.selPages].sort((a, b) => a - b); const keep = await fn(pdf, sel);
    const out = await pdf.save(); S.anns = {}; await load(out); if (keep) { S.selPages = new Set(keep); markThumbs(); }
    changed(); toast(label);
  } catch (err) { toast('Failed: ' + err.message, 5000); console.error(err); }
}
$('#thumbs').addEventListener('click', (e) => {
  const t = e.target.closest('.thumb'); if (!t) return; const i = +t.dataset.i;
  if (e.ctrlKey || e.metaKey) { S.selPages.has(i) ? S.selPages.delete(i) : S.selPages.add(i); }
  else if (e.shiftKey) { const a = Math.min(S.cur, i), b = Math.max(S.cur, i); S.selPages = new Set(Array.from({ length: b - a + 1 }, (_, k) => a + k)); }
  else S.selPages = new Set([i]);
  markThumbs(); if (!e.ctrlKey && !e.shiftKey) goPage(i);
});
let dragFrom = null;
$('#thumbs').addEventListener('dragstart', (e) => { const t = e.target.closest('.thumb'); if (t) { dragFrom = +t.dataset.i; e.dataTransfer.effectAllowed = 'move'; } });
$('#thumbs').addEventListener('dragover', (e) => { if (dragFrom === null) return; e.preventDefault(); document.querySelectorAll('.thumb.drop').forEach((x) => x.classList.remove('drop')); e.target.closest('.thumb')?.classList.add('drop'); });
$('#thumbs').addEventListener('drop', async (e) => {
  const t = e.target.closest('.thumb'); const from = dragFrom; dragFrom = null; document.querySelectorAll('.thumb.drop').forEach((x) => x.classList.remove('drop'));
  if (!t || from === null) return; e.stopPropagation(); const to = +t.dataset.i; if (to === from) return;
  await pageOp(async (pdf) => {
    const n = pdf.getPageCount(), order = [...Array(n).keys()].filter((k) => k !== from); order.splice(to, 0, from);
    const dst = await PDFDocument.create(), pgs = await dst.copyPages(pdf, order); pgs.forEach((p) => dst.addPage(p));
    while (pdf.getPageCount()) pdf.removePage(0); const again = await pdf.copyPages(dst, [...Array(n).keys()]); again.forEach((p) => pdf.addPage(p)); return [to];
  }, 'Page moved');
});
const rot = (d) => () => pageOp((pdf, sel) => { sel.forEach((i) => { const p = pdf.getPage(i); p.setRotation(degrees((((p.getRotation().angle + d) % 360) + 360) % 360)); }); return sel; }, 'Rotated');
$('#pgRotL').onclick = rot(-90); $('#pgRotR').onclick = rot(90);
$('#pgDel').onclick = () => {
  if (S.selPages.size >= S.pages.length) return toast('A PDF needs at least one page');
  pageOp((pdf, sel) => { [...sel].reverse().forEach((i) => pdf.removePage(i)); return [Math.min(sel[0], pdf.getPageCount() - 1)]; }, 'Deleted');
};
$('#pgDup').onclick = () => pageOp(async (pdf, sel) => { let off = 0; for (const i of sel) { const [c] = await pdf.copyPages(pdf, [i + off]); pdf.insertPage(i + off + 1, c); off++; } return sel.map((i, k) => i + k + 1); }, 'Duplicated');
$('#pgBlank').onclick = () => pageOp((pdf, sel) => { const at = sel[sel.length - 1], ref = pdf.getPage(at), { width, height } = ref.getSize(); pdf.insertPage(at + 1, [width, height]); return [at + 1]; }, 'Blank page added');
$('#pgMerge').onclick = () => $('#fileMerge').click();
$('#fileMerge').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return; const other = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true });
  pageOp(async (pdf, sel) => { const at = sel[sel.length - 1] + 1, pgs = await pdf.copyPages(other, other.getPageIndices()); pgs.forEach((p, k) => pdf.insertPage(at + k, p)); return pgs.map((_, k) => at + k); }, `Inserted ${other.getPageCount()} page(s)`);
};
$('#pgExtract').onclick = async () => {
  if (!S.bytes) return;
  const src = await PDFDocument.load(await exportBytes(), { ignoreEncryption: true }), dst = await PDFDocument.create();
  (await dst.copyPages(src, [...S.selPages].sort((a, b) => a - b))).forEach((p) => dst.addPage(p)); const out = await dst.save();
  if (window.api) { if (await window.api.save(out, null, S.name.replace(/\.pdf$/i, '') + '-extract')) toast('Extracted'); }
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([out])); a.download = 'extract.pdf'; a.click(); }
};

initFont().then(() => { updateButtons(); window.__ready = true; });
window.__exportForTest = exportBytes; window.__S = S; window.__openBytes = openBytes;
