// Glow Cursor — светящаяся точка вместо системного курсора.
// Точка сидит на указателе. Появление, масштаб и нажатие идут пружинами Motion.
window.GlowCursor = (() => {
  const finePointer = matchMedia('(pointer: fine) and (hover: hover)');
  const reduceQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const HOT = 'a, button, .ticket, .ticket-stage, .deck-card, .shot-grid button, .draw-board, [role="button"]';
  const TEXT = 'input, textarea, [contenteditable="true"]';
  const SHOW = { type: 'spring', stiffness: 420, damping: 28 };
  const SCALE = { type: 'spring', stiffness: 380, damping: 24 };

  function still() {
    return reduceQuery.matches || !window.Motion;
  }

  function start() {
    if (start.running || !finePointer.matches) return;
    const el = document.getElementById('glow-cursor');
    if (!el) return;
    start.running = true;

    const root = document.documentElement;
    root.classList.add('has-glow-cursor');

    const motion = window.Motion;
    const x = motion ? motion.motionValue(-80) : null;
    const y = motion ? motion.motionValue(-80) : null;
    const scale = motion ? motion.motionValue(1) : null;
    const fade = motion ? motion.motionValue(0) : null;
    const running = { scale: null, fade: null };
    let seen = false;
    let px = -80;
    let py = -80;
    let currentScale = 1;
    let currentFade = 0;
    let lastScale = 1;
    let lastFade = 0;
    let hot = false;
    let down = false;
    let text = false;

    function paint() {
      const left = x ? x.get() : px;
      const top = y ? y.get() : py;
      const size = scale ? scale.get() : currentScale;
      const opacity = fade ? fade.get() : currentFade;
      el.style.transform = `translate(${left}px, ${top}px) scale(${size})`;
      el.style.opacity = String(opacity);
    }

    function springTo(key, value, target, transition) {
      running[key]?.stop();
      if (still() || !value) {
        if (key === 'scale') currentScale = target;
        if (key === 'fade') currentFade = target;
        value?.set(target);
        paint();
        return;
      }
      running[key] = motion.animate(value, target, { ...transition, onUpdate: paint });
    }

    function targetScale() {
      if (text) return 1;
      if (down) return hot ? 0.78 : 0.84;
      if (el.classList.contains('is-grabbing')) return 0.9;
      if (hot) return 1.55;
      return 1;
    }

    function syncState(target) {
      const node = target instanceof Element ? target : null;
      text = !!(node && node.closest(TEXT));
      hot = !text && !!(node && node.closest(HOT));
      const grabbing = !!(node && node.closest('.deck-card.dragging'));
      el.classList.toggle('is-hot', hot);
      el.classList.toggle('is-down', down && !text);
      el.classList.toggle('is-grabbing', grabbing);
      root.classList.toggle('glow-cursor-text', text);
      const nextScale = targetScale();
      const nextFade = seen && !text ? 1 : 0;
      if (nextScale !== lastScale) {
        lastScale = nextScale;
        springTo('scale', scale, nextScale, SCALE);
      }
      if (nextFade !== lastFade) {
        lastFade = nextFade;
        springTo('fade', fade, nextFade, SHOW);
      }
    }

    function moveTo(event) {
      px = event.clientX;
      py = event.clientY;
      if (x && y) {
        x.set(px);
        y.set(py);
      }
      if (!seen) seen = true;
      paint();
      syncState(event.target);
    }

    addEventListener('pointermove', moveTo, { passive: true });
    addEventListener('pointerdown', (event) => {
      down = true;
      moveTo(event);
    }, { passive: true });
    addEventListener('pointerup', (event) => {
      down = false;
      syncState(event.target);
    }, { passive: true });
    addEventListener('pointercancel', (event) => {
      down = false;
      syncState(event.target);
    }, { passive: true });
    document.documentElement.addEventListener('mouseleave', () => {
      seen = false;
      syncState(null);
    });
    document.documentElement.addEventListener('mouseenter', (event) => {
      seen = true;
      moveTo(event);
    });

    paint();
  }

  return { start };
})();
