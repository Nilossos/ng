window.LikeMotion = (() => {
  const ui = { type: 'spring', stiffness: 305, damping: 33 };
  const lively = { type: 'spring', stiffness: 622, damping: 17 };
  const heartPath = 'M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.4 4.5 6.9 4.5c2.1 0 3.6 1.2 5.1 3 1.5-1.8 3-3 5.1-3 3.5 0 5.5 3.5 4.2 6.8-1.8 4.6-9.3 9.2-9.3 9.2z';
  const particles = Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2 - Math.PI / 2);
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => motionQuery.matches || !window.Motion;
  const animate = (...args) => Motion.animate(...args);

  function icon() {
    return `<svg class="like-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${heartPath}" stroke-width="1.9" stroke-linejoin="round"/></svg>`;
  }

  function burst(layer, x, y) {
    if (still()) return;
    const scope = document.createElement('div');
    scope.className = 'like-burst';
    scope.style.left = `${x}px`;
    scope.style.top = `${y}px`;
    scope.innerHTML = `${particles.map(() => '<span class="like-particle"></span>').join('')}
      <svg class="like-heart" viewBox="0 0 24 24"><path d="${heartPath}"/></svg>`;
    layer.append(scope);

    const heart = scope.querySelector('.like-heart');
    const rotate = Math.random() * 30 - 15;
    animate(heart, { scale: [0, 1], opacity: [0, 1], rotate: [0, rotate] }, {
      type: 'spring',
      visualDuration: 0.3,
      bounce: 0.6,
      opacity: { duration: 0.1 },
    });
    scope.querySelectorAll('.like-particle').forEach((dot, i) => {
      const angle = particles[i];
      animate(dot, {
        x: [0, Math.cos(angle) * 84],
        y: [0, Math.sin(angle) * 84],
        scale: [1, 0.2],
        opacity: [1, 1, 0],
      }, { duration: 0.6, ease: [0.2, 0, 0, 1], delay: 0.06 });
    });
    animate(scope, { y: -48, scale: 0.7, opacity: 0 }, { duration: 0.35, ease: 'easeIn', delay: 0.5 })
      .then(() => scope.remove());
  }

  function pointIn(photo, event) {
    const rect = photo.getBoundingClientRect();
    let x = event ? event.clientX - rect.left : -1;
    let y = event ? event.clientY - rect.top : -1;
    if (!event || x <= 0 || y <= 0 || x >= rect.width || y >= rect.height) {
      x = rect.width / 2;
      y = rect.height / 2;
    }
    return { x, y };
  }

  // Double tap likes, a single tap opens the photo, and any drag is left to the slider.
  function bindPhoto(photo, layer, { onLike, onOpen, isDragging }) {
    const isPhoto = (target) => target instanceof Element && !!target.closest('.deck-card');
    let moved = false;
    let origin = null;

    photo.addEventListener('pointerdown', (event) => {
      if (!event.isTrusted) return;
      origin = { x: event.clientX, y: event.clientY };
      moved = false;
    }, true);
    addEventListener('pointermove', (event) => {
      if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 8) moved = true;
    }, true);
    addEventListener('pointerup', () => { origin = null; });

    Motion.press(photo, (_el, down) => {
      if (!down.isTrusted || !isPhoto(down.target)) return;
      const image = down.target.closest('.deck-card').querySelector('img, video');
      let dragged = false;
      const watch = () => { if (moved || isDragging()) dragged = true; };
      addEventListener('pointermove', watch);
      addEventListener('pointerup', watch, true);
      return {
        onComplete(up, { success }) {
          watch();
          removeEventListener('pointermove', watch);
          removeEventListener('pointerup', watch, true);
          if (dragged || !up.isTrusted || up.type !== 'pointerup' || !isPhoto(up.target)) return;
          if (success) {
            const { x, y } = pointIn(photo, up);
            burst(layer, x, y);
            onLike();
          } else if (image.isConnected) {
            onOpen(image);
          }
        },
      };
    }, { count: 2, countTimeout: 0.3 });

    photo.addEventListener('keydown', (event) => {
      if (event.target !== photo || event.repeat) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      const { x, y } = pointIn(photo, null);
      burst(layer, x, y);
      onLike();
    });
  }

  function paintControl(button, liked, animated) {
    button.setAttribute('aria-pressed', liked ? 'true' : 'false');
    const path = button.querySelector('.like-icon path');
    const fill = liked ? '#d9776a' : 'rgba(217, 119, 106, 0)';
    const stroke = liked ? '#d9776a' : '#4e3f58';
    if (animated && !still()) animate(path, { fill, stroke }, { duration: 0.2 });
    else {
      path.style.fill = fill;
      path.style.stroke = stroke;
    }
    if (animated && liked && !still()) {
      animate(button, { scale: [1, 1.12, 1] }, lively);
      animate(button.querySelector('.like-icon'), { scale: [1, 1.35, 1] }, lively);
    }
  }

  function setCount(holder, value, animated) {
    const current = holder.querySelector('.count-now');
    const previous = Number(current.textContent);
    if (previous === value) return;
    if (!animated || still()) {
      current.textContent = value;
      return;
    }
    const dir = value > previous ? 1 : -1;
    const next = document.createElement('span');
    next.className = 'count-now';
    next.textContent = value;
    current.className = 'count-old';
    current.setAttribute('aria-hidden', 'true');
    holder.append(next);
    animate(current, { y: -10 * dir, opacity: 0, filter: 'blur(4px)' }, ui).then(() => current.remove());
    animate(next, { y: [10 * dir, 0], opacity: [0, 1], filter: ['blur(4px)', 'blur(0px)'] }, ui);
  }

  function bindPress(button) {
    if (!window.Motion) return;
    Motion.press(button, () => {
      if (still()) return;
      animate(button, { scale: 0.92 }, ui);
      return () => animate(button, { scale: 1 }, ui);
    });
  }

  return { icon, bindPhoto, paintControl, setCount, bindPress };
})();
