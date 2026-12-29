// Parallax Ticket — альбомная карточка с 3D-наклоном.
// Карточка наклоняется к курсору, слои расходятся по глубине, блик следует за указателем.
// Нажатие открывает альбом. Без курсора карточка слегка покачивается.
// Пружины: Motion.animate / motionValue. Источник: DesignBookmark Parallax Ticket.
window.ParallaxTicket = (() => {
  const TILT = 14;
  const DEPTH = 12;
  const FOLLOW = { type: 'spring', stiffness: 220, damping: 18 };
  const GLARE = { type: 'spring', stiffness: 300, damping: 26 };
  const LIFT = { type: 'spring', stiffness: 300, damping: 18 };
  const reduceQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const mounted = [];

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function still() {
    return reduceQuery.matches || !window.Motion;
  }

  function mount(stage, options = {}) {
    if (!stage) throw new Error('ParallaxTicket: нужен корневой элемент');
    const ticket = stage.querySelector('.ticket');
    const glare = stage.querySelector('.glare');
    if (!ticket) throw new Error('ParallaxTicket: внутри нужен .ticket');

    const motion = window.Motion;
    const layers = [...ticket.querySelectorAll('.layer')].map((el) => ({
      el,
      depth: parseFloat(el.dataset.depth) || 0,
    }));
    const rx = motion.motionValue(0);
    const ry = motion.motionValue(0);
    const glow = motion.motionValue(still() ? 0 : 0.25);
    const lift = motion.motionValue(1);
    const running = { rx: null, ry: null, glow: null, lift: null };
    const stops = [];
    let hover = false;
    let gx = 50;
    let gy = 30;
    let idleX = null;
    let idleY = null;
    let idleTimer = 0;

    function paint() {
      const ox = TILT ? ry.get() / TILT : 0;
      const oy = TILT ? -rx.get() / TILT : 0;
      ticket.style.transform = `rotateX(${rx.get()}deg) rotateY(${ry.get()}deg) scale(${lift.get()})`;
      layers.forEach((layer) => {
        layer.el.style.transform = `translate(${ox * DEPTH * layer.depth}px, ${oy * DEPTH * layer.depth}px)`;
      });
      if (glare) {
        glare.style.setProperty('--g', String(clamp(glow.get(), 0, 1)));
        glare.style.setProperty('--gx', `${hover ? gx : 50 + ox * 30}%`);
        glare.style.setProperty('--gy', `${hover ? gy : 30 + oy * 30}%`);
      }
    }

    function springTo(key, value, target, transition) {
      running[key]?.stop();
      if (still()) {
        value.set(target);
        paint();
        return;
      }
      running[key] = motion.animate(value, target, transition);
    }

    function stopIdle() {
      idleX?.stop();
      idleY?.stop();
      idleX = null;
      idleY = null;
      clearTimeout(idleTimer);
      idleTimer = 0;
    }

    function startIdle() {
      if (still() || hover) return;
      stopIdle();
      idleX = motion.animate(rx, [rx.get(), 4, 0, -4, 0], { duration: 7.2, repeat: Infinity, ease: 'easeInOut' });
      idleY = motion.animate(ry, [ry.get(), 7, 0, -7, 0], { duration: 8.4, repeat: Infinity, ease: 'easeInOut' });
      springTo('glow', glow, 0.25, GLARE);
    }

    function onMove(event) {
      const rect = stage.getBoundingClientRect();
      const nx = clamp(((event.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
      const ny = clamp(((event.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
      gx = (nx + 1) * 50;
      gy = (ny + 1) * 50;
      if (!hover) stopIdle();
      hover = true;
      springTo('rx', rx, -ny * TILT, FOLLOW);
      springTo('ry', ry, nx * TILT, FOLLOW);
      springTo('glow', glow, 1, GLARE);
      paint();
    }

    function onLeave() {
      hover = false;
      springTo('rx', rx, 0, FOLLOW);
      springTo('ry', ry, 0, FOLLOW);
      springTo('glow', glow, 0.25, GLARE);
      idleTimer = setTimeout(startIdle, 420);
    }

    function onDown() {
      springTo('lift', lift, 0.97, LIFT);
    }

    function onUp() {
      springTo('lift', lift, 1, LIFT);
    }

    function openAlbum() {
      options.onOpen?.(stage.dataset.card);
    }

    function onStageClick() {
      openAlbum();
    }

    function onKey(event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openAlbum();
    }

    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerleave', onLeave);
    stage.addEventListener('pointerdown', onDown);
    addEventListener('pointerup', onUp);
    stage.addEventListener('click', onStageClick);
    ticket.addEventListener('keydown', onKey);
    stops.push(() => {
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerleave', onLeave);
      stage.removeEventListener('pointerdown', onDown);
      removeEventListener('pointerup', onUp);
      stage.removeEventListener('click', onStageClick);
      ticket.removeEventListener('keydown', onKey);
    });

    [rx, ry, glow, lift].forEach((value) => {
      if (typeof value.on === 'function') stops.push(value.on('change', paint));
    });
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      if (visible) startIdle();
      else stopIdle();
    }, { threshold: 0.05 });
    observer.observe(stage);
    stops.push(() => observer.disconnect());
    paint();
    startIdle();

    const api = {
      destroy() {
        stopIdle();
        Object.values(running).forEach((anim) => anim?.stop());
        stops.forEach((stop) => stop());
      },
    };
    mounted.push(api);
    return api;
  }

  function destroyAll() {
    while (mounted.length) mounted.pop().destroy();
  }

  return { mount, destroyAll };
})();
