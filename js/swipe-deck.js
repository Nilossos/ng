// Swipe Deck — отдельный компонент колоды.
// Верхняя карточка следует за указателем и наклоняется от точки захвата.
// Карточки сзади поднимаются по мере жеста. Бросок в сторону уводит кадр в конец колоды.
// Пружины: Motion.animate / motionValue. Источник жеста: DesignBookmark Swipe Deck
// и раскладка stack у Motion Gallery (peek / depth / visible).
window.SwipeDeck = (() => {
  const THRESHOLD = 110;
  const SETTLE = { type: 'spring', stiffness: 280, damping: 16 };
  const DEPTH = { type: 'spring', stiffness: 260, damping: 22 };
  const FLING = { type: 'spring', stiffness: 70, damping: 17 };
  const reduceQuery = matchMedia('(prefers-reduced-motion: reduce)');

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function still() {
    return reduceQuery.matches || !window.Motion;
  }

  function mount(root, options = {}) {
    if (!root) throw new Error('SwipeDeck: нужен корневой элемент');

    const motion = window.Motion;
    let items = [];
    let cards = [];
    let order = [];
    let drag = null;
    let locked = false;
    let destroyed = false;
    const stops = [];

    root.classList.add('swipe-deck');
    root.setAttribute('aria-live', 'polite');
    root.tabIndex = 0;

    function syncVideos() {
      cards.forEach((card) => {
        const video = card.el.querySelector('video');
        if (!video) return;
        if (card === order[0] && !card.flying) {
          video.play().catch(() => {});
        } else {
          video.pause();
        }
      });
    }

    function emitChange() {
      const top = order[0];
      syncVideos();
      if (!top) return;
      options.onChange?.(top.index, items[top.index], top);
    }

    function visibleCount() {
      return Math.min(4, Math.max(0, cards.length - 1));
    }

    function paintCard(card) {
      const top = order[0];
      const isTop = card === top;
      const progress = top && !top.flying ? clamp(Math.abs(top.x.get()) / (THRESHOLD * 1.6), 0, 1) : 0;
      const depth = Math.max(0, card.depth.get() - (isTop || card.flying ? 0 : progress));
      const shown = Math.min(depth, 3);
      const scale = 1 - shown * 0.055;
      const rise = shown * -22;
      const fan = shown * (card.index % 2 ? 1.6 : -1.8);
      const tilt = card.x.get() * 0.065 * card.grabSign + (isTop || card.flying ? 0 : fan);
      const x = card.x.get();
      const y = card.y.get() + rise;
      card.el.style.transform = `translate(${x}px, ${y}px) rotate(${tilt}deg) scale(${scale})`;
      card.el.style.opacity = String(clamp(visibleCount() + 0.6 - depth, 0, 1));
      card.el.style.filter = depth > 0.01 ? `brightness(${1 - Math.min(depth, 3) * 0.18})` : '';
      card.el.style.zIndex = String(card.flying ? 50 : 40 - Math.round(card.depthTarget));
      card.el.classList.toggle('is-top', isTop);
      card.el.setAttribute('aria-hidden', isTop ? 'false' : 'true');
      if (card.nextStamp) card.nextStamp.style.opacity = String(isTop || card.flying ? clamp(x / THRESHOLD, 0, 1) : 0);
      if (card.prevStamp) card.prevStamp.style.opacity = String(isTop || card.flying ? clamp(-x / THRESHOLD, 0, 1) : 0);
    }

    function paintAll() {
      cards.forEach(paintCard);
    }

    function setDepthTargets() {
      order.forEach((card, index) => {
        card.depthTarget = index;
        if (still()) card.depth.set(index);
        else motion.animate(card.depth, index, DEPTH);
      });
    }

    function stopCardMotion(card) {
      card.anims.forEach((anim) => anim.stop());
      card.anims = [];
    }

    function springValue(card, value, target, transition) {
      if (still()) {
        value.set(target);
        return Promise.resolve();
      }
      const anim = motion.animate(value, target, transition);
      card.anims.push(anim);
      return anim;
    }

    function resetCard(card, depth) {
      stopCardMotion(card);
      card.flying = false;
      card.x.set(0);
      card.y.set(0);
      card.depth.set(depth);
      card.el.classList.remove('dragging');
    }

    function recycle(card) {
      resetCard(card, order.length + 0.5);
      setDepthTargets();
      paintAll();
    }

    function fling(dir, vx = 0, vy = 0) {
      const card = order[0];
      if (!card || card.flying || locked || order.length < 2) return;
      locked = true;
      const progress = clamp(Math.abs(card.x.get()) / (THRESHOLD * 1.6), 0, 1);
      order.forEach((item) => {
        if (item !== card) item.depth.set(Math.max(0, item.depth.get() - progress));
      });
      card.flying = true;
      stopCardMotion(card);
      const flyX = dir * Math.max(innerWidth * 0.55, Math.abs(card.x.get()) + 420);
      const flyY = card.y.get() + clamp(vy * 0.2, -120, 120);
      order = [...order.slice(1), card];
      emitChange();
      setDepthTargets();

      if (still()) {
        recycle(card);
        locked = false;
        return;
      }

      const xAnim = motion.animate(card.x, flyX, { ...FLING, velocity: dir * Math.max(Math.abs(vx), 1500) });
      const yAnim = motion.animate(card.y, flyY, { ...FLING, velocity: vy * 0.2 });
      card.anims.push(xAnim, yAnim);
      Promise.all([xAnim, yAnim]).then(() => {
        if (destroyed) return;
        recycle(card);
        locked = false;
      }).catch(() => {
        locked = false;
      });
    }

    function bringToFront(index) {
      const nextIndex = ((index % items.length) + items.length) % items.length;
      const current = order[0];
      if (!current || current.index === nextIndex || locked) return;
      const target = cards.find((card) => card.index === nextIndex);
      if (!target) return;
      locked = true;
      order = [target, ...order.filter((card) => card !== target)];
      target.x.set(0);
      target.y.set(still() ? 0 : 28);
      target.depth.set(0);
      setDepthTargets();
      emitChange();
      paintAll();
      if (still()) {
        locked = false;
        return;
      }
      springValue(target, target.y, 0, SETTLE).then(() => {
        locked = false;
      }).catch(() => {
        locked = false;
      });
    }

    function onPointerDown(event) {
      const card = order[0];
      if (!card || event.currentTarget !== card.el || card.flying || locked) return;
      const rect = card.el.getBoundingClientRect();
      drag = {
        card,
        id: event.pointerId,
        x0: event.clientX - card.x.get(),
        y0: event.clientY - card.y.get(),
        lx: event.clientX,
        ly: event.clientY,
        lt: performance.now(),
        vx: 0,
        vy: 0,
        moved: false,
      };
      card.grabSign = event.clientY < rect.top + rect.height / 2 ? 1 : -1;
      stopCardMotion(card);
      card.el.classList.add('dragging');
      try { card.el.setPointerCapture(event.pointerId); } catch { /* capture is optional */ }
    }

    function onPointerMove(event) {
      if (!drag || event.pointerId !== drag.id) return;
      const now = performance.now();
      const dt = Math.max(1, now - drag.lt) / 1000;
      drag.vx = drag.vx * 0.5 + ((event.clientX - drag.lx) / dt) * 0.5;
      drag.vy = drag.vy * 0.5 + ((event.clientY - drag.ly) / dt) * 0.5;
      drag.lx = event.clientX;
      drag.ly = event.clientY;
      drag.lt = now;
      const x = event.clientX - drag.x0;
      const y = (event.clientY - drag.y0) * 0.6;
      if (Math.hypot(x, y) > 8) drag.moved = true;
      drag.card.x.set(x);
      drag.card.y.set(y);
      paintAll();
    }

    function onPointerUp(event) {
      if (!drag || event.pointerId !== drag.id) return;
      const { card, vx, vy, moved } = drag;
      drag = null;
      card.el.classList.remove('dragging');
      const x = card.x.get();
      const dir = Math.abs(x) > THRESHOLD
        ? Math.sign(x)
        : Math.abs(vx) > 700 && Math.sign(vx) === Math.sign(x || vx)
          ? Math.sign(vx)
          : 0;
      if (dir) {
        fling(dir, vx, vy);
        return;
      }
      stopCardMotion(card);
      springValue(card, card.x, 0, SETTLE);
      springValue(card, card.y, 0, SETTLE);
      if (!moved) options.onTap?.(items[card.index], event);
    }

    function bindCard(card) {
      const down = (event) => onPointerDown(event);
      const move = (event) => onPointerMove(event);
      const up = (event) => onPointerUp(event);
      card.el.addEventListener('pointerdown', down);
      card.el.addEventListener('pointermove', move);
      card.el.addEventListener('pointerup', up);
      card.el.addEventListener('pointercancel', up);
      stops.push(() => {
        card.el.removeEventListener('pointerdown', down);
        card.el.removeEventListener('pointermove', move);
        card.el.removeEventListener('pointerup', up);
        card.el.removeEventListener('pointercancel', up);
      });
    }

    function build(nextItems, startIndex = 0) {
      cards.forEach((card) => stopCardMotion(card));
      items = nextItems.slice();
      root.replaceChildren();
      cards = items.map((item, index) => {
        const el = document.createElement('article');
        el.className = 'deck-card';
        el.dataset.index = String(index);
        el.setAttribute('aria-label', item.alt || item.caption || `Кадр ${index + 1}`);
        const media = item.video
          ? `<video src="${item.src}" muted playsinline loop preload="metadata" draggable="false"></video>`
          : `<img src="${item.src}" alt="${item.alt || item.caption || ''}" draggable="false">`;
        el.innerHTML = `
          ${media}
          <span class="deck-stamp next">Дальше</span>
          <span class="deck-stamp prev">Назад</span>`;
        root.append(el);
        const card = {
          el,
          index,
          item,
          x: motion.motionValue(0),
          y: motion.motionValue(0),
          depth: motion.motionValue(index),
          depthTarget: index,
          grabSign: 1,
          flying: false,
          anims: [],
          nextStamp: el.querySelector('.deck-stamp.next'),
          prevStamp: el.querySelector('.deck-stamp.prev'),
        };
        if (typeof card.x.on === 'function') {
          card.x.on('change', paintAll);
          card.y.on('change', paintAll);
          card.depth.on('change', paintAll);
        }
        bindCard(card);
        return card;
      });
      const start = items.length ? ((startIndex % items.length) + items.length) % items.length : 0;
      order = cards.length ? [...cards.slice(start), ...cards.slice(0, start)] : [];
      setDepthTargets();
      paintAll();
      emitChange();
      syncVideos();
    }

    function onKey(event) {
      if (event.target !== root && !root.contains(event.target)) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        fling(1);
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        const prev = order[0] ? (order[0].index - 1 + items.length) % items.length : 0;
        bringToFront(prev);
      }
    }

    root.addEventListener('keydown', onKey);
    stops.push(() => root.removeEventListener('keydown', onKey));

    build(options.items || [], options.startIndex || 0);

    return {
      setItems(nextItems, startIndex = 0) {
        if (destroyed) return;
        locked = false;
        drag = null;
        build(nextItems, startIndex);
      },
      next() { fling(1); },
      prev() {
        if (!order[0] || !items.length) return;
        bringToFront(order[0].index - 1);
      },
      goTo(index) { bringToFront(index); },
      getIndex() { return order[0] ? order[0].index : 0; },
      isDragging() { return !!drag && drag.moved; },
      destroy() {
        destroyed = true;
        stops.forEach((stop) => stop());
        cards.forEach((card) => stopCardMotion(card));
        root.replaceChildren();
      },
    };
  }

  return { mount };
})();
