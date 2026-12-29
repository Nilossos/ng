window.CellDraw = (() => {
  const COLS = 16;
  const ROWS = 26;
  let boardCols = COLS;
  let boardRows = ROWS;
  const POLL_MS = 4000;
  const LOOP_GAP = 900;
  const FADE_OUT = 0.9;
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => motionQuery.matches || !window.Motion;

  const $ = (id) => document.getElementById(id);

  let boardCanvas = null;
  let boardBox = null;
  let painted = new Set();
  let boardPops = new Map();
  let strokes = [];
  let recording = false;
  let drawing = false;
  let recordStart = 0;
  let duration = 0;
  let previewing = false;
  let previewStart = 0;
  let previewCursor = 0;

  let gallery = [];
  let savedKey = '';
  let floats = [];
  let galleryIndex = 0;
  let galleryAnim = null;
  let galleryCards = [];
  const galleryMotion = { x: 0 };
  let sliderDrag = null;
  let deletingId = '';

  let pointerX = -1e4;
  let pointerY = -1e4;
  let prevX = pointerX;
  let prevY = pointerY;
  let seen = false;
  let loopOn = false;

  function toast(text) {
    const el = $('toast');
    if (!el) return;
    el.hidden = false;
    el.textContent = text;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function setStatus(text) {
    const el = $('draw-status');
    if (el) el.textContent = text;
  }

  function cellPitch() {
    const cell = (window.PointerCollision && PointerCollision.CELL) || 20;
    const gap = (window.PointerCollision && PointerCollision.GAP) || 2;
    return { cell, gap, pitch: cell + gap };
  }

  function inflate(rect) {
    if (window.PointerCollision && PointerCollision.inflate) return PointerCollision.inflate(rect);
    return rect;
  }

  function hits(x0, y0, x1, y1, rect) {
    const api = window.PointerCollision;
    if (!api) return false;
    return api.pointInRect(x1, y1, rect) || api.segmentHitsRect(x0, y0, x1, y1, rect);
  }

  function gridSize(cols, rows) {
    const { cell, gap } = cellPitch();
    return {
      w: cols * cell + Math.max(0, cols - 1) * gap,
      h: rows * cell + Math.max(0, rows - 1) * gap,
    };
  }

  function makeCanvas(cols, rows) {
    const canvas = document.createElement('canvas');
    const size = gridSize(cols, rows);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(size.w * dpr));
    canvas.height = Math.max(1, Math.round(size.h * dpr));
    canvas.style.width = `${size.w}px`;
    canvas.style.height = `${size.h}px`;
    canvas.dataset.cols = String(cols);
    canvas.dataset.rows = String(rows);
    canvas.dataset.dpr = String(dpr);
    return canvas;
  }

  function paintCanvas(canvas, lit, options = {}) {
    if (!canvas) return;
    const cols = Number(canvas.dataset.cols) || 1;
    const rows = Number(canvas.dataset.rows) || 1;
    const dpr = Number(canvas.dataset.dpr) || 1;
    const { cell, pitch } = cellPitch();
    const ctx = canvas.getContext('2d');
    const now = performance.now();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < cols * rows; i += 1) {
      const on = lit.has(i);
      if (!on && options.onlyLit) continue;
      const col = i % cols;
      const row = Math.floor(i / cols);
      let scale = 1;
      let alpha = 1;
      const popped = options.pops && options.pops.get(i);
      if (on && popped) {
        const t = Math.min(1, (now - popped) / 180);
        scale = 0.72 + 0.28 * t;
        alpha = 0.2 + 0.8 * t;
        if (t >= 1) options.pops.delete(i);
      }
      const size = cell * scale;
      const x = col * pitch + (cell - size) / 2;
      const y = row * pitch + (cell - size) / 2;
      ctx.globalAlpha = on ? alpha : 1;
      if (on) {
        ctx.shadowBlur = 10;
        ctx.shadowColor = 'rgba(255, 255, 255, 0.9)';
        ctx.fillStyle = '#fff';
      } else {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#433e4c';
      }
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, size, size, 3);
      else ctx.rect(x, y, size, size);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  function paintBoard() {
    paintCanvas(boardCanvas, painted, { pops: boardPops });
  }

  function clearBoard() {
    painted = new Set();
    boardPops = new Map();
    paintBoard();
  }

  function lightBoard(index, record) {
    const max = boardCols * boardRows;
    if (index < 0 || index >= max || painted.has(index)) return;
    painted.add(index);
    if (!still()) boardPops.set(index, performance.now());
    paintBoard();
    if (record && recording) {
      if (!strokes.length) recordStart = performance.now();
      strokes.push({ t: Math.round(performance.now() - recordStart), i: index });
    }
  }

  function measureBoard() {
    const board = $('draw-board');
    boardBox = board ? board.getBoundingClientRect() : null;
  }

  function cellRect(index) {
    const { cell, pitch } = cellPitch();
    const col = index % boardCols;
    const row = Math.floor(index / boardCols);
    const left = boardBox.left + 10 + col * pitch;
    const top = boardBox.top + 10 + row * pitch;
    return inflate({ left, top, right: left + cell, bottom: top + cell });
  }

  function detectBoard() {
    if (!drawing || previewing || !boardBox) return;
    const x1 = pointerX;
    const y1 = pointerY;
    const fromX = prevX;
    const fromY = prevY;
    const moved = fromX !== x1 || fromY !== y1;
    if (!seen) return;
    const { pitch } = cellPitch();
    const pad = 2;
    const minX = Math.min(fromX, x1) - pad;
    const maxX = Math.max(fromX, x1) + pad;
    const minY = Math.min(fromY, y1) - pad;
    const maxY = Math.max(fromY, y1) + pad;
    const originX = boardBox.left + 10;
    const originY = boardBox.top + 10;
    const c0 = Math.max(0, Math.floor((minX - originX) / pitch));
    const r0 = Math.max(0, Math.floor((minY - originY) / pitch));
    const c1 = Math.min(boardCols - 1, Math.floor((maxX - originX) / pitch));
    const r1 = Math.min(boardRows - 1, Math.floor((maxY - originY) / pitch));
    for (let row = r0; row <= r1; row += 1) {
      for (let col = c0; col <= c1; col += 1) {
        const index = row * boardCols + col;
        const rect = cellRect(index);
        if (hits(fromX, fromY, x1, y1, rect) || (!moved && PointerCollision.pointInRect(x1, y1, rect))) {
          lightBoard(index, true);
        }
      }
    }
  }

  function drawingSize(drawing) {
    const { cell, gap } = cellPitch();
    return {
      w: drawing.cols * cell + Math.max(0, drawing.cols - 1) * gap,
      h: drawing.rows * cell + Math.max(0, drawing.rows - 1) * gap,
    };
  }

  function cropDrawing(data) {
    const cols = Number(data.cols) || boardCols;
    const rows = Number(data.rows) || boardRows;
    const strokes = Array.isArray(data.strokes) ? data.strokes : [];
    if (!strokes.length) {
      return { id: data.id, cols: 1, rows: 1, duration: 0, strokes: [] };
    }
    let minC = cols;
    let minR = rows;
    let maxC = 0;
    let maxR = 0;
    strokes.forEach((stroke) => {
      const col = stroke.i % cols;
      const row = Math.floor(stroke.i / cols);
      minC = Math.min(minC, col);
      maxC = Math.max(maxC, col);
      minR = Math.min(minR, row);
      maxR = Math.max(maxR, row);
    });
    const nextCols = maxC - minC + 1;
    return {
      id: data.id,
      cols: nextCols,
      rows: maxR - minR + 1,
      duration: Number(data.duration) || 0,
      strokes: strokes.map((stroke) => {
        const col = stroke.i % cols;
        const row = Math.floor(stroke.i / cols);
        return { t: stroke.t, i: (row - minR) * nextCols + (col - minC) };
      }),
    };
  }

  function instanceCount() {
    if (innerWidth < 800) return 1;
    if (innerWidth < 1600) return 2;
    return 3;
  }

  function inDeadCenter(x, y, w, h) {
    const main = document.querySelector('main');
    if (!main) return false;
    const box = main.getBoundingClientRect();
    const cx = x + w / 2;
    const cy = y + h / 2;
    const insetX = Math.min(200, box.width * 0.24);
    return cx > box.left + insetX && cx < box.right - insetX && cy > 90 && cy < innerHeight - 90;
  }

  function pickSpot(w, h, others) {
    const pad = 10;
    const maxX = Math.max(pad, innerWidth - w - pad);
    const maxY = Math.max(pad, innerHeight - h - pad);
    for (let n = 0; n < 28; n += 1) {
      let x;
      let y = pad + Math.random() * Math.max(0, maxY - pad);
      if (Math.random() < 0.78) {
        const left = Math.random() < 0.5;
        const band = Math.min(maxX - pad, Math.max(48, innerWidth * 0.2));
        x = left ? pad + Math.random() * band : maxX - Math.random() * band;
      } else {
        x = pad + Math.random() * Math.max(0, maxX - pad);
      }
      x = Math.min(maxX, Math.max(pad, x));
      y = Math.min(maxY, Math.max(pad, y));
      if (inDeadCenter(x, y, w, h) && Math.random() < 0.88) continue;
      const stacked = others.some((spot) => x < spot.x + w && x + w > spot.x && y < spot.y + h && y + h > spot.y);
      if (stacked) continue;
      return { x, y };
    }
    return { x: Math.random() < 0.5 ? pad : maxX, y: pad + Math.random() * Math.max(0, maxY - pad) };
  }

  function clearFloat(item) {
    if (!item) return;
    item.lit.clear();
    item.pops.clear();
    item.cursor = 0;
    paintCanvas(item.canvas, item.lit, { onlyLit: true, pops: item.pops });
  }

  function lightFloat(item, index, pop) {
    const max = item.drawing.cols * item.drawing.rows;
    if (!item || index < 0 || index >= max || item.lit.has(index)) return;
    item.lit.add(index);
    if (pop && !still()) item.pops.set(index, performance.now());
    paintCanvas(item.canvas, item.lit, { onlyLit: true, pops: item.pops });
  }

  function placeFloat(item, others) {
    const size = drawingSize(item.drawing);
    const spot = pickSpot(size.w, size.h, others);
    item.x = spot.x;
    item.y = spot.y;
    item.root.style.left = `${spot.x}px`;
    item.root.style.top = `${spot.y}px`;
    if (item.fade) item.fade.stop();
    if (item.drift) item.drift.stop();
    item.canvas.style.transform = '';
    if (!still()) {
      item.fade = Motion.animate(item.root, { opacity: [0, 1] }, { duration: 0.35, ease: 'easeOut' });
      item.drift = Motion.animate(item.canvas, { y: [0, -14, 0] }, {
        duration: 5.6 + Math.random() * 2.8,
        repeat: Infinity,
        ease: 'easeInOut',
      });
    }
  }

  function makeFloat(index, drawing) {
    const sky = $('draw-sky');
    const root = document.createElement('div');
    root.className = 'draw-float';
    const canvas = makeCanvas(drawing.cols, drawing.rows);
    root.append(canvas);
    sky.append(root);
    return {
      root,
      canvas,
      drawing,
      lit: new Set(),
      pops: new Map(),
      cursor: 0,
      start: performance.now() + index * 420,
      fading: false,
      x: 0,
      y: 0,
    };
  }

  function layoutFloats() {
    const sky = $('draw-sky');
    if (!sky) return;
    sky.replaceChildren();
    floats = [];
    if (!gallery.length) return;
    const count = instanceCount();
    const spots = [];
    for (let i = 0; i < count; i += 1) {
      const drawing = gallery[gallery.length - 1 - (i % gallery.length)];
      const item = makeFloat(i, drawing);
      placeFloat(item, spots);
      spots.push({ x: item.x, y: item.y });
      if (still()) drawing.strokes.forEach((stroke) => lightFloat(item, stroke.i, false));
      floats.push(item);
    }
  }

  function applyFloatFrame(item, elapsed, reset) {
    if (reset) clearFloat(item);
    const strokes = item.drawing.strokes;
    if (still()) {
      strokes.forEach((stroke) => lightFloat(item, stroke.i, false));
      return;
    }
    while (item.cursor < strokes.length && strokes[item.cursor].t <= elapsed) {
      lightFloat(item, strokes[item.cursor].i, true);
      item.cursor += 1;
    }
  }

  function applyPreview(elapsed, reset) {
    if (reset) {
      clearBoard();
      previewCursor = 0;
    }
    if (still()) {
      strokes.forEach((stroke) => lightBoard(stroke.i, false));
      return;
    }
    while (previewCursor < strokes.length && strokes[previewCursor].t <= elapsed) {
      lightBoard(strokes[previewCursor].i, false);
      previewCursor += 1;
    }
  }

  function tickPlayback() {
    const now = performance.now();
    if (boardPops.size) paintBoard();
    floats.forEach((item) => {
      if (item.pops.size) paintCanvas(item.canvas, item.lit, { onlyLit: true, pops: item.pops });
    });
    if (previewing) {
      const elapsed = now - previewStart;
      applyPreview(elapsed, false);
      if (elapsed > duration + LOOP_GAP) {
        previewStart = now;
        applyPreview(0, true);
      }
    }
    if (!gallery.length || still() || !floats.length) return;
    floats.forEach((item, index) => {
      if (item.fading) return;
      const elapsed = now - item.start;
      if (elapsed < 0) return;
      applyFloatFrame(item, elapsed, false);
      const hold = Math.max(item.drawing.duration, 400) + LOOP_GAP;
      if (elapsed > hold) fadeOutFloat(item, index);
    });
  }

  function fadeOutFloat(item, index) {
    if (item.fading) return;
    item.fading = true;
    if (item.fade) item.fade.stop();
    item.fade = Motion.animate(item.root, { opacity: [1, 0] }, { duration: FADE_OUT, ease: 'easeInOut' });
    item.fade.finished.then(() => {
      if (!item.fading || !item.root.isConnected) return;
      const others = floats.filter((other) => other !== item).map((other) => ({ x: other.x, y: other.y }));
      applyFloatFrame(item, 0, true);
      placeFloat(item, others);
      item.start = performance.now() + index * 80;
      item.fading = false;
    }).catch(() => {
      item.fading = false;
    });
  }

  function startLoop() {
    if (loopOn || !window.Motion) return;
    loopOn = true;
    Motion.frame.read(() => {
      if (drawing && !previewing && $('draw-board')) {
        if (!boardBox) measureBoard();
        detectBoard();
      }
      prevX = pointerX;
      prevY = pointerY;
    }, true);
    Motion.frame.render(() => {
      if (document.hidden) return;
      tickPlayback();
    }, true);
  }

  function markPointer(event) {
    if (!seen) {
      prevX = event.clientX;
      prevY = event.clientY;
    }
    pointerX = event.clientX;
    pointerY = event.clientY;
    seen = true;
  }

  function rebaseDrawing(data) {
    const list = Array.isArray(data.strokes) ? data.strokes.slice() : [];
    if (!list.length) {
      return { id: data.id, cols: data.cols || COLS, rows: data.rows || ROWS, duration: 0, strokes: [] };
    }
    const t0 = list.reduce((min, stroke) => Math.min(min, stroke.t), list[0].t);
    const next = list
      .map((stroke) => ({ t: Math.max(0, Math.round(stroke.t - t0)), i: stroke.i }))
      .sort((a, b) => a.t - b.t);
    const last = next[next.length - 1].t;
    return {
      id: data.id,
      cols: data.cols || COLS,
      rows: data.rows || ROWS,
      duration: Math.max(400, last, Math.round((Number(data.duration) || 0) - t0)),
      strokes: next,
    };
  }

  function currentPayload() {
    const list = strokes.length
      ? strokes
      : [...painted].map((i) => ({ t: 0, i }));
    return cropDrawing(rebaseDrawing({
      cols: boardCols,
      rows: boardRows,
      duration,
      strokes: list,
    }));
  }

  function normalizeGallery(data) {
    if (data && Array.isArray(data.drawings)) {
      return data.drawings.map((item) => cropDrawing(rebaseDrawing(item))).filter((item) => item.strokes.length);
    }
    if (data && Array.isArray(data.strokes) && data.strokes.length) {
      return [cropDrawing(rebaseDrawing(data))];
    }
    return [];
  }

  async function loadDrawing() {
    const res = await fetch('/api/drawing', { cache: 'no-store' });
    if (!res.ok) throw new Error('drawing load failed');
    return res.json();
  }

  function galleryItems() {
    return gallery.slice().reverse();
  }

  function syncGalleryNav() {
    const prev = $('drawings-prev');
    const next = $('drawings-next');
    const count = $('drawings-count');
    const total = gallery.length;
    if (count) count.textContent = total ? `${galleryIndex + 1} / ${total}` : '';
    if (!prev || !next) return;
    prev.disabled = galleryIndex <= 0 || total < 2;
    next.disabled = galleryIndex >= total - 1 || total < 2;
  }

  function fitThumb(thumb, canvas) {
    const size = drawingSize({
      cols: Number(canvas.dataset.cols) || 1,
      rows: Number(canvas.dataset.rows) || 1,
    });
    const maxW = Math.max(40, thumb.clientWidth - 24);
    const maxH = Math.max(40, thumb.clientHeight - 24);
    const scale = Math.min(1, maxW / size.w, maxH / size.h);
    canvas.style.transform = '';
    canvas.style.width = `${Math.max(1, Math.round(size.w * scale))}px`;
    canvas.style.height = `${Math.max(1, Math.round(size.h * scale))}px`;
  }

  function layoutSlider(progress = galleryMotion.x) {
    galleryCards.forEach((card, index) => {
      const delta = index - progress;
      const abs = Math.min(2.6, Math.abs(delta));
      const x = delta * 248;
      const y = abs * 12;
      const scale = 1 - abs * 0.12;
      const rotate = Math.max(-18, Math.min(18, delta * -11));
      const opacity = Math.max(0, 1 - abs * 0.4);
      card.style.transform = `translate3d(${x}px, ${y}px, ${-abs * 90}px) rotateY(${rotate}deg) scale(${scale})`;
      card.style.opacity = String(opacity);
      card.style.zIndex = String(30 - Math.round(abs * 10));
      card.classList.toggle('is-active', Math.round(progress) === index);
      card.style.pointerEvents = abs > 1.7 ? 'none' : 'auto';
    });
    syncGalleryNav();
    syncDots();
  }

  function syncDots() {
    const root = $('drawings-dots');
    if (!root) return;
    [...root.children].forEach((dot, index) => {
      const active = index === galleryIndex;
      dot.classList.toggle('is-active', active);
      dot.setAttribute('aria-selected', String(active));
      const width = active ? 22 : 8;
      if (still()) dot.style.width = `${width}px`;
      else Motion.animate(dot, { width }, { duration: 0.28, ease: 'easeOut' });
    });
  }

  function renderDots() {
    const root = $('drawings-dots');
    if (!root) return;
    root.replaceChildren();
    galleryItems().forEach((_, index) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'drawings-dot';
      dot.setAttribute('aria-label', `Рисунок ${index + 1}`);
      dot.addEventListener('click', () => goGallery(index));
      root.append(dot);
    });
    syncDots();
  }

  function goGallery(index, instant) {
    if (!gallery.length) {
      galleryIndex = 0;
      galleryMotion.x = 0;
      syncGalleryNav();
      return;
    }
    galleryIndex = Math.max(0, Math.min(gallery.length - 1, index));
    if (galleryAnim) galleryAnim.stop();
    if (instant || still()) {
      galleryMotion.x = galleryIndex;
      layoutSlider();
      return;
    }
    galleryAnim = Motion.animate(galleryMotion.x, galleryIndex, {
      type: 'spring',
      stiffness: 170,
      damping: 22,
      onUpdate: (latest) => {
        galleryMotion.x = latest;
        layoutSlider(latest);
      },
    });
  }

  function renderGallery() {
    const root = $('drawings-grid');
    if (!root) return;
    const items = galleryItems();
    galleryIndex = Math.max(0, Math.min(galleryIndex, Math.max(0, items.length - 1)));
    galleryCards = [];
    if (!items.length) {
      root.innerHTML = '<article class="drawing-card is-active"><p>Пока нет рисунков</p></article>';
      renderDots();
      syncGalleryNav();
      return;
    }
    root.replaceChildren();
    items.forEach((drawing, index) => {
      const card = document.createElement('article');
      card.className = 'drawing-card';
      if (drawing.id) card.dataset.id = drawing.id;
      const meta = document.createElement('div');
      meta.className = 'drawing-meta';
      meta.innerHTML = `<span>${String(index + 1).padStart(2, '0')}</span><span>${drawing.cols}×${drawing.rows}</span>`;
      const thumb = document.createElement('div');
      thumb.className = 'drawing-thumb';
      const canvas = makeCanvas(drawing.cols, drawing.rows);
      const lit = new Set(drawing.strokes.map((stroke) => stroke.i));
      paintCanvas(canvas, lit);
      thumb.append(canvas);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'drawing-delete';
      remove.textContent = 'Удалить';
      remove.disabled = deletingId === drawing.id;
      card.append(meta, thumb, remove);
      card.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        if (index !== galleryIndex) goGallery(index);
      });
      root.append(card);
      galleryCards.push(card);
      fitThumb(thumb, canvas);
    });
    renderDots();
    goGallery(galleryIndex, true);
    requestAnimationFrame(() => {
      galleryCards.forEach((card) => {
        const thumb = card.querySelector('.drawing-thumb');
        const canvas = thumb && thumb.querySelector('canvas');
        if (thumb && canvas) fitThumb(thumb, canvas);
      });
      layoutSlider();
    });
  }

  async function deleteDrawing(id) {
    if (!id || deletingId) return;
    deletingId = id;
    renderGallery();
    try {
      const res = await fetch(`/api/drawing?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('drawing delete failed');
      applySaved(await res.json());
      toast('Рисунок удалён');
    } catch (err) {
      toast('Не удалось удалить рисунок');
    } finally {
      deletingId = '';
      renderGallery();
    }
  }

  function applySaved(data) {
    const next = normalizeGallery(data);
    const key = JSON.stringify(next);
    if (key === savedKey) return;
    savedKey = key;
    gallery = next;
    renderGallery();
    layoutFloats();
  }

  async function saveDrawing() {
    const payload = currentPayload();
    if (!payload.strokes.length) {
      setStatus('Сначала нарисуйте что-нибудь');
      return;
    }
    setStatus('Сохраняем…');
    const res = await fetch('/api/drawing', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('drawing save failed');
    applySaved(await res.json());
    setStatus('Сохранено — рисунок появился в «Мои рисунки» и на фоне');
    toast('Рисунок сохранён');
  }

  function startRecord() {
    previewing = false;
    recording = true;
    drawing = false;
    strokes = [];
    duration = 0;
    recordStart = performance.now();
    clearBoard();
    $('draw-record').disabled = true;
    $('draw-stop').disabled = false;
    setStatus('Идёт запись. Рисуйте по клеткам');
  }

  function playPreview() {
    if (!strokes.length) return;
    previewing = true;
    previewStart = performance.now();
    applyPreview(0, true);
    $('draw-stop').disabled = false;
    setStatus('Повтор записи');
  }

  function stopRecord() {
    if (!recording) return;
    recording = false;
    drawing = false;
    duration = Math.max(400, strokes.length ? strokes[strokes.length - 1].t : 0);
    $('draw-record').disabled = false;
    if (!strokes.length) {
      $('draw-stop').disabled = true;
      setStatus('Запись пустая — попробуйте ещё раз');
      return;
    }
    playPreview();
    setStatus('Запись готова. Можно сохранить или нажать Повтор');
  }

  function fitBoard() {
    const board = $('draw-board');
    const { pitch } = cellPitch();
    const width = Math.max(pitch, board.clientWidth - 20);
    boardCols = Math.max(16, Math.floor(width / pitch));
    boardRows = ROWS;
  }

  function layoutBoard(keepPaint) {
    const board = $('draw-board');
    const prevCols = boardCols;
    const prevRows = boardRows;
    const previous = keepPaint ? [...painted] : [];
    fitBoard();
    if (keepPaint && prevCols === boardCols && prevRows === boardRows && boardCanvas) return;
    boardCanvas = makeCanvas(boardCols, boardRows);
    board.replaceChildren(boardCanvas);
    painted = new Set();
    boardPops = new Map();
    paintBoard();
    if (keepPaint && prevCols === boardCols) {
      previous.forEach((index) => {
        if (index < boardCols * boardRows) lightBoard(index, false);
      });
    }
  }

  function bindStudio() {
    const board = $('draw-board');
    layoutBoard(false);

    board.addEventListener('pointerdown', (event) => {
      if (previewing) {
        previewing = false;
        clearBoard();
      }
      try { board.setPointerCapture(event.pointerId); } catch (err) {}
      prevX = event.clientX;
      prevY = event.clientY;
      markPointer(event);
      drawing = true;
      measureBoard();
      detectBoard();
    });
    board.addEventListener('pointermove', markPointer);
    const endDraw = () => { drawing = false; };
    board.addEventListener('pointerup', endDraw);
    board.addEventListener('pointercancel', endDraw);
    addEventListener('pointermove', markPointer, { passive: true });

    $('draw-record').addEventListener('click', startRecord);
    $('draw-stop').addEventListener('click', () => {
      if (recording) stopRecord();
      else playPreview();
    });
    $('draw-clear').addEventListener('click', () => {
      previewing = false;
      recording = false;
      strokes = [];
      duration = 0;
      $('draw-record').disabled = false;
      $('draw-stop').disabled = true;
      clearBoard();
      setStatus('Поле очищено');
    });
    $('draw-save').addEventListener('click', () => saveDrawing().catch(() => {
      setStatus('Не удалось сохранить рисунок');
      toast('Не удалось сохранить рисунок');
    }));
    const galleryRoot = $('drawings-grid');
    const slider = $('drawings-slider');
    if (galleryRoot) {
      galleryRoot.addEventListener('click', (event) => {
        const button = event.target.closest('.drawing-delete');
        if (!button) return;
        const card = button.closest('.drawing-card');
        deleteDrawing(card && card.dataset.id);
      });
    }
    if (slider) {
      slider.addEventListener('pointerdown', (event) => {
        if (event.target.closest('button') || gallery.length < 2) return;
        sliderDrag = { x: event.clientX, start: galleryMotion.x, id: event.pointerId };
        try { slider.setPointerCapture(event.pointerId); } catch (err) {}
      });
      slider.addEventListener('pointermove', (event) => {
        if (!sliderDrag || event.pointerId !== sliderDrag.id) return;
        const dx = event.clientX - sliderDrag.x;
        galleryMotion.x = sliderDrag.start - dx / 248;
        layoutSlider(galleryMotion.x);
      });
      const endDrag = (event) => {
        if (!sliderDrag || (event && event.pointerId !== sliderDrag.id)) return;
        const dx = event ? event.clientX - sliderDrag.x : 0;
        const from = Math.round(sliderDrag.start);
        let next = Math.round(galleryMotion.x);
        if (Math.abs(dx) > 42) next = from + (dx < 0 ? 1 : -1);
        sliderDrag = null;
        goGallery(next);
      };
      slider.addEventListener('pointerup', endDrag);
      slider.addEventListener('pointercancel', endDrag);
      let wheelLock = 0;
      slider.addEventListener('wheel', (event) => {
        if (gallery.length < 2) return;
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if (Math.abs(delta) < 8) return;
        event.preventDefault();
        const now = performance.now();
        if (now < wheelLock) return;
        wheelLock = now + 420;
        goGallery(galleryIndex + (delta > 0 ? 1 : -1));
      }, { passive: false });
    }
    if ($('drawings-prev')) $('drawings-prev').addEventListener('click', () => goGallery(galleryIndex - 1));
    if ($('drawings-next')) $('drawings-next').addEventListener('click', () => goGallery(galleryIndex + 1));
    addEventListener('resize', () => {
      boardBox = null;
      layoutBoard(true);
      layoutFloats();
      galleryCards.forEach((card) => {
        const thumb = card.querySelector('.drawing-thumb');
        const canvas = thumb && thumb.querySelector('canvas');
        if (thumb && canvas) fitThumb(thumb, canvas);
      });
      layoutSlider();
    });
    addEventListener('scroll', () => { boardBox = null; }, { passive: true });
    document.addEventListener('visibilitychange', () => {
      floats.forEach((item) => {
        if (document.hidden) {
          item.drift?.pause?.();
          item.fade?.pause?.();
        } else {
          item.drift?.play?.();
          item.fade?.play?.();
        }
      });
    });
  }

  async function start() {
    if (!$('draw-board') || start.running) return;
    start.running = true;
    bindStudio();
    layoutFloats();
    startLoop();
    try {
      applySaved(await loadDrawing());
    } catch (err) {
      console.error(err);
    }
    setInterval(() => {
      if (document.hidden) return;
      loadDrawing().then(applySaved).catch(() => {});
    }, POLL_MS);
  }

  return { start };
})();
