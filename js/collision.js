window.PointerCollision = (() => {
  const CELL = 20;
  const GAP = 2;
  const PITCH = CELL + GAP;
  const FADE = 0.72;
  const GAP_PAD = 1;
  const ZONE_MS = 240;
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => motionQuery.matches;

  // Slab method: a segment hits a box only when it is inside both axis slabs at once.
  // Source: https://motion.dev/magazine/collision-detection-in-hover-detection
  function axisRange(p0, p1, min, max) {
    const delta = p1 - p0;
    if (delta === 0) {
      if (p0 < min || p0 > max) return null;
      return { enter: 0, exit: 1 };
    }
    const tMin = (min - p0) / delta;
    const tMax = (max - p0) / delta;
    return { enter: Math.min(tMin, tMax), exit: Math.max(tMin, tMax) };
  }

  function segmentHitsRect(x0, y0, x1, y1, rect) {
    const x = axisRange(x0, x1, rect.left, rect.right);
    const y = axisRange(y0, y1, rect.top, rect.bottom);
    if (!x || !y) return false;
    const enter = Math.max(x.enter, y.enter);
    const exit = Math.min(x.exit, y.exit);
    return enter < exit && exit > 0 && enter < 1;
  }

  function pointInRect(x, y, rect) {
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function inflate(rect) {
    return {
      left: rect.left - GAP_PAD,
      right: rect.right + GAP_PAD,
      top: rect.top - GAP_PAD,
      bottom: rect.bottom + GAP_PAD,
    };
  }

  function start() {
    if (!window.Motion || start.running) return;
    start.running = true;

    const root = document.getElementById('light-grid');
    if (!root) return;

    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    root.replaceChildren(canvas);
    const ctx = canvas.getContext('2d');

    let cols = 1;
    let rows = 1;
    let heat = new Float32Array(0);
    let hoverIndex = -1;
    const active = new Set();
    let zones = [];
    let zonesAt = 0;
    let boardRect = null;
    let dirty = true;
    let dpr = 1;

    function cellRect(index) {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const left = col * PITCH;
      const top = row * PITCH;
      return inflate({ left, top, right: left + CELL, bottom: top + CELL });
    }

    function overlaps(a, b) {
      return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    }

    function viewSize() {
      const view = document.documentElement;
      return {
        width: Math.max(1, root.clientWidth || view.clientWidth),
        height: Math.max(1, root.clientHeight || view.clientHeight),
      };
    }

    function resizeCanvas() {
      const size = viewSize();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(size.width * dpr));
      canvas.height = Math.max(1, Math.round(size.height * dpr));
      canvas.style.width = `${size.width}px`;
      canvas.style.height = `${size.height}px`;
      dirty = true;
    }

    let laidWidth = 0;
    let laidHeight = 0;

    function layout() {
      const size = viewSize();
      if (size.width === laidWidth && size.height === laidHeight && heat.length) return;
      laidWidth = size.width;
      laidHeight = size.height;
      cols = Math.max(1, Math.ceil(size.width / PITCH));
      rows = Math.max(1, Math.ceil(size.height / PITCH));
      heat = new Float32Array(cols * rows);
      hoverIndex = -1;
      active.clear();
      resizeCanvas();
      zonesAt = 0;
    }

    layout();
    addEventListener('resize', layout);
    if (window.ResizeObserver) new ResizeObserver(layout).observe(root);

    const pointerX = Motion.motionValue(-1e4);
    const pointerY = Motion.motionValue(-1e4);
    let prevX = pointerX.get();
    let prevY = pointerY.get();
    let seen = false;
    let lastTime = performance.now();

    function markPointer(event) {
      if (!seen) {
        prevX = event.clientX;
        prevY = event.clientY;
      }
      pointerX.set(event.clientX);
      pointerY.set(event.clientY);
      seen = true;
    }

    addEventListener('pointermove', markPointer, { passive: true });
    addEventListener('pointerdown', markPointer, { passive: true });

    function parseColor(value) {
      const rgb = String(value).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/);
      if (rgb) {
        return { r: +rgb[1], g: +rgb[2], b: +rgb[3], a: rgb[4] === undefined ? 1 : +rgb[4] };
      }
      const srgb = String(value).match(/color\(srgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+))?\)/);
      if (!srgb) return null;
      return {
        r: +srgb[1] * 255,
        g: +srgb[2] * 255,
        b: +srgb[3] * 255,
        a: srgb[4] === undefined ? 1 : +srgb[4],
      };
    }

    function isBright(color) {
      if (!color || color.a < 0.55) return false;
      return (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) / 255 >= 0.9;
    }

    function brightZones() {
      const next = [];
      const nodes = document.querySelectorAll([
        '.draw-studio-card',
        '.drawing-card',
        '.memory',
        '.insta-side',
        '.admin-bar',
        '.toast',
        '.admin-toggle',
        '.auth-toggle',
        '.auth-card',
        '.album-create',
        '.album-dialog-head button',
        '.comment-form',
        '.back',
        '.reactions button',
        '.admin-panel',
        '.lightbox img',
        '.lightbox video',
      ].join(','));
      nodes.forEach((el) => {
        if (el.closest('[hidden]')) return;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return;
        if (!isBright(parseColor(style.backgroundColor))) return;
        const rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) return;
        next.push(rect);
      });
      return next;
    }

    function overDrawBoard(x, y) {
      if (!boardRect) refreshBoard();
      return !!(boardRect && pointInRect(x, y, boardRect));
    }

    function heatCell(index) {
      if (index < 0 || index >= heat.length) return;
      heat[index] = 1;
      active.add(index);
      dirty = true;
    }

    function visitTrail(x0, y0, x1, y1, moved) {
      const pad = GAP_PAD + 1;
      const minX = Math.min(x0, x1) - pad;
      const maxX = Math.max(x0, x1) + pad;
      const minY = Math.min(y0, y1) - pad;
      const maxY = Math.max(y0, y1) + pad;
      const c0 = Math.max(0, Math.floor(minX / PITCH));
      const c1 = Math.min(cols - 1, Math.floor(maxX / PITCH));
      const r0 = Math.max(0, Math.floor(minY / PITCH));
      const r1 = Math.min(rows - 1, Math.floor(maxY / PITCH));
      let nextHover = -1;
      for (let row = r0; row <= r1; row += 1) {
        for (let col = c0; col <= c1; col += 1) {
          const index = row * cols + col;
          const rect = cellRect(index);
          const overlapping = pointInRect(x1, y1, rect);
          if (overlapping) nextHover = index;
          if (overlapping || (moved && !still() && segmentHitsRect(x0, y0, x1, y1, rect))) {
            heatCell(index);
          }
        }
      }
      hoverIndex = nextHover;
    }

    function detect() {
      if (document.hidden) return;
      const x1 = pointerX.get();
      const y1 = pointerY.get();
      const fromX = prevX;
      const fromY = prevY;
      const moved = fromX !== x1 || fromY !== y1;
      prevX = x1;
      prevY = y1;
      if (!seen || !moved) return;
      if (overDrawBoard(x1, y1)) {
        hoverIndex = -1;
        return;
      }
      visitTrail(fromX, fromY, x1, y1, moved);
    }

    function refreshBoard() {
      const board = document.getElementById('draw-board');
      boardRect = board ? board.getBoundingClientRect() : null;
    }

    addEventListener('scroll', () => {
      boardRect = null;
      zonesAt = 0;
    }, { passive: true });

    function draw() {
      if (!dirty) return;
      dirty = false;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
      active.forEach((index) => {
        const value = heat[index];
        if (value <= 0.02) return;
        const col = index % cols;
        const row = Math.floor(index / cols);
        const rect = cellRect(index);
        const peach = zones.some((zone) => overlaps(rect, zone));
        ctx.globalAlpha = value;
        ctx.shadowBlur = 10;
        ctx.shadowColor = peach ? 'rgba(255, 176, 120, 0.9)' : 'rgba(255, 255, 255, 0.85)';
        ctx.fillStyle = peach ? '#ffc49a' : '#fff';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(col * PITCH, row * PITCH, CELL, CELL, 3);
        else ctx.rect(col * PITCH, row * PITCH, CELL, CELL);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
    }

    function fade() {
      if (document.hidden) return;
      const now = performance.now();
      const step = Math.min(0.05, (now - lastTime) / 1000) / FADE;
      lastTime = now;
      if (!active.size && hoverIndex < 0) {
        if (dirty) draw();
        return;
      }
      if (now - zonesAt > ZONE_MS) {
        zones = brightZones();
        refreshBoard();
        zonesAt = now;
      }
      if (hoverIndex >= 0) heatCell(hoverIndex);
      const cooled = [];
      active.forEach((index) => {
        if (index !== hoverIndex) heat[index] = Math.max(0, heat[index] - step);
        const rect = cellRect(index);
        if (boardRect && overlaps(rect, boardRect)) heat[index] = 0;
        if (heat[index] <= 0) cooled.push(index);
        else dirty = true;
      });
      cooled.forEach((index) => {
        active.delete(index);
        dirty = true;
      });
      draw();
    }

    // Keep-alive: 20px squares stay under the pointer for the whole session.
    // Source: https://motion.dev/docs/frame
    Motion.frame.read(detect, true);
    Motion.frame.render(fade, true);
  }

  return { start, segmentHitsRect, pointInRect, inflate, CELL, GAP };
})();
