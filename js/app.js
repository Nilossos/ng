(() => {
  const state = {
    data: null,
    admin: false,
    dirty: false,
    cardId: null,
    shotIndex: 0,
    deck: null,
    lenis: null,
    heroLottie: null,
  };

  const $ = (id) => document.getElementById(id);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function toast(text) {
    const el = $('toast');
    el.hidden = false;
    el.textContent = text;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function paintBokeh() {
    const container = $('bokeh');
    if (!container || container.childElementCount) return;
    for (let i = 0; i < 22; i += 1) {
      const dot = document.createElement('div');
      dot.className = 'bokeh';
      const size = 7 + (i % 6) * 3;
      dot.style.width = `${size}px`;
      dot.style.height = `${size}px`;
      dot.style.left = `${(i * 37) % 100}%`;
      dot.style.top = `${(i * 53) % 100}%`;
      dot.style.animationDuration = `${3.6 + (i % 5) * 0.7}s`;
      dot.style.animationDelay = `${-i * 0.35}s`;
      container.appendChild(dot);
    }
  }

  async function loadLibrary() {
    const res = await fetch('/api/library', { cache: 'no-store' });
    if (!res.ok) throw new Error('load failed');
    return res.json();
  }

  function allCards() {
    return state.data.themes.flatMap((theme) => theme.cards.map((card) => ({ theme, card })));
  }

  function cardById(id) {
    return allCards().find((item) => item.card.id === id) || null;
  }

  function currentShot() {
    const found = cardById(state.cardId);
    if (!found) return null;
    return found.card.album[state.shotIndex] || found.card.album[0] || null;
  }

  function markDirty() {
    state.dirty = true;
    $('save-state').textContent = 'Есть несохранённые правки';
  }

  function scrollToEl(el) {
    if (!el) return;
    if (state.lenis && !reduce) state.lenis.scrollTo(el, { offset: -18, duration: 1.05 });
    else el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  function visibleCards() {
    return allCards();
  }

  function playLottie(container, path) {
    if (!window.lottie || !container) return null;
    return lottie.loadAnimation({
      container,
      renderer: 'svg',
      loop: true,
      autoplay: !reduce,
      path,
    });
  }

  function renderHero() {
    const g = state.data.greeting;
    $('lede').textContent = g.subtitle;
    const shots = allCards().slice(0, 3).map(({ card }) => card.preview);
    $('hero-collage').innerHTML = shots.map((src) => `<img src="${src}" alt="">`).join('');
    if (state.heroLottie) state.heroLottie.destroy();
    state.heroLottie = playLottie($('hero-lottie'), 'lottie/hero.json');
    if (state.heroLottie) {
      const heroWatch = new IntersectionObserver((entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        if (!state.heroLottie) return;
        if (visible && !reduce && !document.hidden) state.heroLottie.play();
        else state.heroLottie.pause();
      }, { threshold: 0.05 });
      heroWatch.observe($('hero-lottie'));
    }
    if (!reduce && window.gsap) {
      gsap.from('.hero-copy > *', { y: 22, opacity: 0, duration: 0.85, stagger: 0.08, ease: 'power2.out' });
      gsap.from('.hero-collage img', { y: 28, opacity: 0, duration: 0.95, stagger: 0.12, ease: 'power2.out' });
      document.querySelectorAll('.hero-collage img').forEach((img, index) => {
        const rotate = [-6, 5, -1][index] || 0;
        gsap.set(img, { rotate });
        gsap.to(img, {
          y: index % 2 ? 14 : -14,
          rotate: rotate + (index % 2 ? 1.6 : -1.6),
          duration: 2.6 + index * 0.35,
          yoyo: true,
          repeat: -1,
          ease: 'sine.inOut',
        });
      });
      gsap.fromTo('.wave-rule path', { strokeDasharray: 1800, strokeDashoffset: 1800 }, {
        strokeDashoffset: 0,
        duration: 1.6,
        ease: 'power1.inOut',
      });
    }
  }

  function renderQuotes() {
    $('quotes').innerHTML = (state.data.quotes || []).map((item, index) => (
      `<blockquote class="quote" data-aos="${index % 2 ? 'fade-left' : 'fade-right'}"><p>${item.text}</p><span>${item.note}</span></blockquote>`
    )).join('');
  }

  function renderAlbums() {
    const items = visibleCards();
    if (window.ParallaxTicket) ParallaxTicket.destroyAll();
    $('album-grid').innerHTML = items.map(({ theme, card }) => `
      <div class="ticket-stage" data-card="${card.id}" data-aos="zoom-in">
        <button class="ticket" type="button" aria-label="${card.title}. Открыть альбом">
          <div class="side front">
            <div class="layer l-bg" data-depth=".25" style="background-image:url('${card.preview}')"></div>
            <div class="shade"></div>
            <div class="layer l-text" data-depth=".9">
              <div class="ticket-title">${card.title}</div>
              <div class="ticket-meta">
                <span>${theme.title} · ${theme.kicker}</span>
                <b>${String(card.album.length).padStart(2, '0')}</b>
              </div>
            </div>
            <div class="glare"></div>
          </div>
        </button>
      </div>`).join('');
    $('album-grid').querySelectorAll('.ticket-stage').forEach((stage) => {
      ParallaxTicket.mount(stage, { onOpen: (id) => openMemory(id) });
    });
    if (window.AOS) AOS.refresh();
  }

  function refreshLists() {
    renderAlbums();
  }

  function commentsFor(card, shot) {
    if (shot && shot.comments && shot.comments.length) return shot.comments;
    return card.comments || [];
  }

  function renderComments(card, shot) {
    const items = commentsFor(card, shot);
    $('memory-comments').innerHTML = items.length
      ? items.map((item) => `<li><strong>${item.author}</strong><span>${item.text}</span></li>`).join('')
      : '<li><span>Пока без комментариев</span></li>';
  }

  function renderGrid(card) {
    $('shot-grid').innerHTML = card.album.map((shot, index) => `
      <button type="button" data-shot="${index}" aria-current="${index === state.shotIndex ? 'true' : 'false'}">
        <img src="${shot.src}" alt="${shot.caption || shot.description || ''}">
      </button>`).join('');
  }

  function showShot(index, animateCaption) {
    const found = cardById(state.cardId);
    if (!found) return;
    const { card } = found;
    state.shotIndex = Math.max(0, Math.min(index, card.album.length - 1));
    const shot = card.album[state.shotIndex];
    $('shot-caption').textContent = shot.caption || shot.description || card.caption;
    $('shot-count').textContent = `${state.shotIndex + 1} / ${card.album.length}`;
    renderComments(card, shot);
    renderReactions(shot);
    $('shot-grid').querySelectorAll('button').forEach((button) => {
      button.setAttribute('aria-current', Number(button.dataset.shot) === state.shotIndex ? 'true' : 'false');
    });
    if (state.admin) {
      $('edit-comments').value = commentsFor(card, shot).map((item) => `${item.author}: ${item.text}`).join('\n');
    }
    if (animateCaption && !reduce && window.gsap) {
      gsap.fromTo('#shot-caption', { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' });
      gsap.fromTo('#memory-comments', { opacity: 0, x: 12 }, { opacity: 1, x: 0, duration: 0.35, ease: 'power2.out' });
    }
  }

  function deckItems(card) {
    return card.album.map((shot) => ({
      id: shot.id,
      src: shot.src,
      alt: shot.caption || shot.description || card.title,
      caption: shot.caption || shot.description || '',
    }));
  }

  function openMemory(id) {
    const found = cardById(id);
    if (!found) return;
    state.cardId = id;
    state.shotIndex = 0;
    const { theme, card } = found;
    $('memory').hidden = false;
    $('memory-kicker').textContent = `${theme.title} · ${(card.people || []).join(', ')}`;
    $('memory-title').textContent = card.title;
    $('memory-caption').textContent = card.caption;
    $('memory-story').innerHTML = (card.story || [card.caption]).map((text) => `<p>${text}</p>`).join('');
    if (!state.deck) {
      state.deck = SwipeDeck.mount($('swipe-deck'), {
        items: deckItems(card),
        startIndex: 0,
        onChange(index) { showShot(index, true); },
      });
    } else {
      state.deck.setItems(deckItems(card), 0);
    }
    renderGrid(card);
    $('shot-grid').querySelectorAll('button').forEach((button) => {
      button.addEventListener('click', () => {
        if (state.deck) state.deck.goTo(Number(button.dataset.shot));
      });
    });
    showShot(0, false);
    paintAdmin(card);
    scrollToEl($('memory'));
    if (!reduce && window.gsap) {
      gsap.from('#insta', { opacity: 0, y: 18, duration: 0.5, ease: 'power2.out' });
      gsap.from('.shot-grid button', { opacity: 0, y: 12, duration: 0.4, stagger: 0.06, ease: 'power2.out' });
    }
    if (window.AOS) AOS.refresh();
  }

  function setLiked(shot, liked) {
    if (!shot || !!shot.liked === liked) return;
    shot.reactions = shot.reactions || { like: 0, warm: 0, remember: 0 };
    shot.reactions.like = Math.max(0, (shot.reactions.like || 0) + (liked ? 1 : -1));
    if (liked) shot.liked = true;
    else delete shot.liked;
    const button = $('memory-reactions').querySelector('[data-react="like"]');
    LikeMotion.paintControl(button, liked, true);
    LikeMotion.setCount(button.querySelector('.react-count'), shot.reactions.like, true);
    saveLibrary(true).catch(() => toast('Не удалось сохранить реакцию'));
  }

  function renderReactions(shot) {
    const reactions = (shot && shot.reactions) || { like: 0, warm: 0, remember: 0 };
    const labels = { like: 'Нравится', warm: 'Тепло', remember: 'Помню' };
    $('memory-reactions').innerHTML = Object.keys(labels).map((key) => (
      `<button type="button" data-react="${key}">${key === 'like' ? LikeMotion.icon() : ''}<span>${labels[key]} · </span><span class="react-count"><span class="count-now">${reactions[key] || 0}</span></span></button>`
    )).join('');
    $('memory-reactions').querySelectorAll('button').forEach((button) => {
      const key = button.dataset.react;
      if (key === 'like') {
        LikeMotion.paintControl(button, !!(shot && shot.liked), false);
        LikeMotion.bindPress(button);
        button.addEventListener('click', () => setLiked(currentShot(), !currentShot()?.liked));
        return;
      }
      button.addEventListener('click', () => {
        const current = currentShot();
        if (!current) return;
        current.reactions = current.reactions || { like: 0, warm: 0, remember: 0 };
        current.reactions[key] = (current.reactions[key] || 0) + 1;
        LikeMotion.setCount(button.querySelector('.react-count'), current.reactions[key], true);
        if (!reduce && window.gsap) gsap.fromTo(button, { scale: 0.92 }, { scale: 1, duration: 0.28, ease: 'back.out(2)' });
        saveLibrary(true).catch(() => toast('Не удалось сохранить реакцию'));
      });
    });
  }

  function bindPhotoLike() {
    LikeMotion.bindPhoto($('swipe-deck'), $('like-layer'), {
      onLike() {
        setLiked(currentShot(), true);
      },
      onOpen(img) {
        if ($('memory').hidden) return;
        openLightbox(img.getAttribute('src'), img.getAttribute('alt'));
      },
      isDragging: () => !!state.deck && state.deck.isDragging(),
    });
  }

  function paintAdmin(card) {
    $('admin-panel').hidden = !state.admin;
    if (!state.admin) return;
    const shot = card.album[state.shotIndex] || card.album[0];
    $('edit-caption').value = card.caption || '';
    $('edit-story').value = (card.story || []).join('\n');
    $('edit-comments').value = commentsFor(card, shot).map((item) => `${item.author}: ${item.text}`).join('\n');
    $('edit-order').innerHTML = card.album.map((item, index) => `
      <li class="order-row">
        <span>${String(index + 1).padStart(2, '0')} · ${item.caption || item.description}</span>
        <span>
          <button type="button" data-move="${index}" data-dir="-1">Выше</button>
          <button type="button" data-move="${index}" data-dir="1">Ниже</button>
        </span>
      </li>`).join('');
  }

  function bindAdminFields() {
    $('edit-caption').addEventListener('input', () => {
      const found = cardById(state.cardId);
      if (!found) return;
      found.card.caption = $('edit-caption').value;
      $('memory-caption').textContent = found.card.caption;
      markDirty();
    });
    $('edit-story').addEventListener('input', () => {
      const found = cardById(state.cardId);
      if (!found) return;
      found.card.story = $('edit-story').value.split('\n').map((line) => line.trim()).filter(Boolean);
      $('memory-story').innerHTML = found.card.story.map((text) => `<p>${text}</p>`).join('');
      markDirty();
    });
    $('edit-comments').addEventListener('input', () => {
      const found = cardById(state.cardId);
      const shot = currentShot();
      if (!found || !shot) return;
      const comments = $('edit-comments').value.split('\n').map((line) => {
        const cut = line.indexOf(':');
        if (cut < 0) return { author: 'Гость', text: line.trim() };
        return { author: line.slice(0, cut).trim() || 'Гость', text: line.slice(cut + 1).trim() };
      }).filter((item) => item.text);
      shot.comments = comments;
      renderComments(found.card, shot);
      markDirty();
    });
    $('edit-order').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-move]');
      const found = cardById(state.cardId);
      if (!button || !found) return;
      const index = Number(button.dataset.move);
      const next = index + Number(button.dataset.dir);
      if (next < 0 || next >= found.card.album.length) return;
      const album = found.card.album;
      [album[index], album[next]] = [album[next], album[index]];
      found.card.preview = album[0].src;
      markDirty();
      openMemory(found.card.id);
    });
  }

  function openLightbox(src, caption) {
    const box = $('lightbox');
    $('lightbox-image').src = src;
    $('lightbox-image').alt = caption || '';
    $('lightbox-caption').textContent = caption || '';
    box.hidden = false;
    if (!reduce && window.gsap) {
      gsap.fromTo(box, { opacity: 0 }, { opacity: 1, duration: 0.35 });
      gsap.fromTo('#lightbox-image', { scale: 0.94, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.4, ease: 'power2.out' });
    }
  }

  function closeLightbox() {
    $('lightbox').hidden = true;
  }

  async function saveLibrary(quiet) {
    if (!quiet) $('save-state').textContent = 'Сохраняем…';
    const res = await fetch('/api/library', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state.data),
    });
    if (!res.ok) throw new Error('save failed');
    state.dirty = false;
    $('save-state').textContent = 'Сохранено в базу';
    if (!quiet) toast('Сохранено в базу');
  }

  function bindChrome() {
    $('back-btn').addEventListener('click', () => {
      $('memory').hidden = true;
      scrollToEl($('albums-title'));
    });
    $('admin-btn').addEventListener('click', () => {
      state.admin = !state.admin;
      document.body.classList.toggle('admin', state.admin);
      $('admin-btn').setAttribute('aria-pressed', state.admin ? 'true' : 'false');
      $('admin-bar').hidden = !state.admin;
      if (state.cardId) paintAdmin(cardById(state.cardId).card);
      else toast('Откройте альбом, чтобы править подпись и порядок');
    });
    $('save-btn').addEventListener('click', () => saveLibrary(false).catch(() => toast('Не удалось сохранить')));
    $('lightbox-close').addEventListener('click', closeLightbox);
    $('lightbox').addEventListener('click', (event) => { if (event.target.id === 'lightbox') closeLightbox(); });
    addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeLightbox();
    });
    bindAdminFields();
    bindPhotoLike();
    document.addEventListener('visibilitychange', () => {
      document.documentElement.classList.toggle('page-hidden', document.hidden);
      if (!state.heroLottie) return;
      if (document.hidden) state.heroLottie.pause();
      else if (!reduce) state.heroLottie.play();
      if (window.gsap) {
        if (document.hidden) gsap.globalTimeline.pause();
        else gsap.globalTimeline.resume();
      }
    });
  }

  function startMotion() {
    if (window.AOS) AOS.init({ duration: reduce ? 0 : 780, once: true, offset: 48, easing: 'ease-out-cubic' });
    if (!reduce && window.Lenis) {
      state.lenis = new Lenis({ duration: 1.15, smoothWheel: true });
      const raf = (time) => {
        if (!document.hidden) state.lenis.raf(time);
        requestAnimationFrame(raf);
      };
      requestAnimationFrame(raf);
      state.lenis.on('scroll', ({ progress }) => {
        $('scroll-progress').style.transform = `scaleX(${progress})`;
      });
    }
    if (!reduce && window.gsap) {
      addEventListener('scroll', () => {
        const y = window.scrollY;
        gsap.set('.hero-collage', { y: y * 0.08 });
      }, { passive: true });
    }
  }

  async function boot() {
    paintBokeh();
    if (window.GlowCursor) GlowCursor.start();
    if (window.PointerCollision) PointerCollision.start();
    if (window.CellDraw) CellDraw.start();
    try {
      state.data = await loadLibrary();
      renderHero();
      renderQuotes();
      refreshLists();
      bindChrome();
      startMotion();
      $('loader').hidden = true;
    } catch (err) {
      $('loader').innerHTML = '<p>Не удалось открыть библиотеку. Запустите node server.mjs</p>';
      console.error(err);
    }
  }

  boot();
})();
