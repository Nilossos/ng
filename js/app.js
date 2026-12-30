(() => {
  const state = {
    data: null,
    user: null,
    admin: false,
    dirty: false,
    cardId: null,
    shotIndex: 0,
    deck: null,
    lenis: null,
    heroLottie: null,
    chromeBound: false,
    motionStarted: false,
    drawStarted: false,
  };

  const $ = (id) => document.getElementById(id);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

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

  async function loadUser() {
    const res = await fetch('/api/me', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return data.user || null;
  }

  function paintAuth() {
    $('auth-btn').textContent = state.user ? `${state.user.name} · Выйти` : 'Выйти';
    $('album-create-btn').hidden = !state.user;
    $('admin-btn').hidden = !(state.user && state.user.admin);
    if (!state.user) closeAlbumDialog();
    if (!(state.user && state.user.admin) && state.admin) {
      state.admin = false;
      document.body.classList.remove('admin');
      $('admin-btn').setAttribute('aria-pressed', 'false');
      $('admin-bar').hidden = true;
    }
    paintCommentBox();
    paintAlbumUpload();
    if (state.user && state.user.admin) loadAccounts();
  }

  async function loadAccounts() {
    const res = await fetch('/api/users', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    $('account-list').innerHTML = (data.users || []).map((user) => (
      `<li>${escapeHtml(user.name)} · ${escapeHtml(user.login)}${user.admin ? ' · админ' : ''}</li>`
    )).join('');
  }

  function paintCommentBox() {
    const logged = !!state.user;
    $('comment-form').hidden = !logged;
    $('comment-hint').hidden = logged;
  }

  function paintAlbumUpload() {
    const found = cardById(state.cardId);
    const mine = !!(state.user && found && found.card.ownerId === state.user.id);
    $('album-upload').hidden = !mine;
  }

  function resetStage() {
    const stage = $('stage');
    stage.hidden = true;
    if (!window.gsap) return;
    gsap.set('.stage-line', { scaleY: 0, opacity: 1 });
    gsap.set('.stage-panel-left', { xPercent: 0 });
    gsap.set('.stage-panel-right', { xPercent: 0 });
  }

  function showStage() {
    const stage = $('stage');
    stage.hidden = false;
    if (!window.gsap) return;
    gsap.set('.stage-line', { scaleY: 0, opacity: 1 });
    gsap.set('.stage-panel-left', { xPercent: 0 });
    gsap.set('.stage-panel-right', { xPercent: 0 });
  }

  async function waitForPage() {
    const media = [...document.querySelectorAll('#hero-collage img, #hero-collage video')];
    await Promise.all(media.map((el) => {
      if (el.tagName === 'IMG' && el.complete) return Promise.resolve();
      if (el.tagName === 'VIDEO' && el.readyState >= 2) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => resolve();
        el.addEventListener('load', done, { once: true });
        el.addEventListener('loadeddata', done, { once: true });
        el.addEventListener('error', done, { once: true });
        setTimeout(done, 2500);
      });
    }));
  }

  async function playStageReveal() {
    showStage();
    if (reduce || !window.gsap) {
      resetStage();
      return;
    }
    await gsap.timeline()
      .fromTo('.stage-line', { scaleY: 0 }, { scaleY: 1, duration: 0.7, ease: 'power2.inOut' })
      .to('.stage-line', { opacity: 0, duration: 0.12 })
      .to('.stage-panel-left', { xPercent: -100, duration: 0.9, ease: 'power3.inOut' }, '<')
      .to('.stage-panel-right', { xPercent: 100, duration: 0.9, ease: 'power3.inOut' }, '<');
    resetStage();
  }

  function openAuth() {
    document.body.classList.add('locked');
    document.body.classList.remove('revealing');
    $('loader').hidden = true;
    $('top').hidden = true;
    document.querySelector('.top-actions').hidden = true;
    $('memory').hidden = true;
    $('lightbox').hidden = true;
    resetStage();
    closeAlbumDialog();
    $('auth-error').hidden = true;
    $('auth-dialog').hidden = false;
    if (!reduce && window.gsap) {
      gsap.fromTo('#auth-dialog', { opacity: 0 }, { opacity: 1, duration: 0.25 });
      gsap.fromTo('.auth-card', { y: 16, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3, ease: 'power2.out' });
    }
    $('auth-login').focus();
  }

  function closeAuth() {
    $('auth-dialog').hidden = true;
  }

  function openAlbumDialog() {
    const dialog = $('album-dialog');
    dialog.hidden = false;
    if (!reduce && window.gsap) {
      gsap.fromTo(dialog, { opacity: 0 }, { opacity: 1, duration: 0.22 });
      gsap.fromTo('.album-create', { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.32, ease: 'power2.out' });
    }
    $('album-title').focus();
  }

  function closeAlbumDialog() {
    const dialog = $('album-dialog');
    if (!dialog || dialog.hidden) return;
    dialog.hidden = true;
    $('album-create').reset();
  }

  async function enterApp() {
    closeAuth();
    $('loader').hidden = true;
    document.body.classList.remove('locked');
    document.body.classList.add('revealing');
    showStage();
    $('top').hidden = false;
    document.querySelector('.top-actions').hidden = false;
    state.data = await loadLibrary();
    renderHero();
    refreshLists();
    if (!state.chromeBound) {
      bindChrome();
      state.chromeBound = true;
    }
    paintAuth();
    if (!state.motionStarted) {
      startMotion();
      state.motionStarted = true;
    }
    if (!state.drawStarted && window.CellDraw) {
      CellDraw.start();
      state.drawStarted = true;
    }
    if (window.AOS) AOS.refresh();
    await waitForPage();
    await playStageReveal();
    document.body.classList.remove('locked');
    document.body.classList.remove('revealing');
  }

  function fileMime(file) {
    if (file.type) return file.type;
    const ext = String(file.name || '').split('.').pop().toLowerCase();
    return {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      gif: 'image/gif',
      mp4: 'video/mp4',
      webm: 'video/webm',
    }[ext] || '';
  }

  function isVideo(shot) {
    return String((shot && (shot.mime || shot.previewMime)) || '').startsWith('video/');
  }

  function mediaMarkup(src, mime, alt) {
    if (String(mime || '').startsWith('video/')) {
      return `<video src="${src}" muted playsinline preload="metadata"></video>`;
    }
    return `<img src="${src}" alt="${escapeHtml(alt || '')}">`;
  }

  async function uploadAlbumPhotos(albumId, files) {
    for (const file of files) {
      const mime = fileMime(file);
      const res = await fetch(`/api/albums/${encodeURIComponent(albumId)}/photos`, {
        method: 'POST',
        headers: {
          'Content-Type': mime,
          'X-Caption': encodeURIComponent(file.name.replace(/\.[^.]+$/, '')),
        },
        body: file,
      });
      if (!res.ok) throw new Error('upload failed');
    }
  }

  async function reloadLibrary(openId) {
    state.data = await loadLibrary();
    refreshLists();
    if (openId && cardById(openId)) openMemory(openId);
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
    const shots = allCards().filter(({ card }) => card.preview).slice(0, 3);
    $('hero-collage').innerHTML = shots.map(({ card }) => mediaMarkup(card.preview, card.previewMime, '')).join('');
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
      gsap.from('.hero-collage img, .hero-collage video', { y: 28, opacity: 0, duration: 0.95, stagger: 0.12, ease: 'power2.out' });
      document.querySelectorAll('.hero-collage img, .hero-collage video').forEach((img, index) => {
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

  function isMine(card) {
    return !!(state.user && card.ownerId === state.user.id);
  }

  function ticketPreview(card) {
    if (!card.preview) {
      return `<div class="layer l-bg l-empty" data-depth=".25">
        <div class="empty-album" aria-hidden="true">
          <span class="empty-album-snow s1"></span>
          <span class="empty-album-snow s2"></span>
          <span class="empty-album-snow s3"></span>
          <span class="empty-album-frame"></span>
          <span class="empty-album-hill"></span>
        </div>
      </div>`;
    }
    if (isVideo({ mime: card.previewMime })) {
      return `<video class="layer l-bg" data-depth=".25" src="${card.preview}" muted playsinline preload="metadata"></video>`;
    }
    return `<div class="layer l-bg" data-depth=".25" style="background-image:url('${card.preview}')"></div>`;
  }

  function ticketMarkup({ theme, card }) {
    return `
      <div class="ticket-stage" data-card="${card.id}" data-aos="zoom-in">
        <button class="ticket" type="button" aria-label="${escapeHtml(card.title)}. Открыть альбом">
          <div class="side front">
            ${ticketPreview(card)}
            <div class="shade"></div>
            <div class="layer l-text" data-depth=".9">
              <div class="ticket-title">${escapeHtml(card.title)}</div>
              <div class="ticket-meta">
                <span>${escapeHtml(card.ownerName || theme.title)} · ${escapeHtml(theme.kicker)}</span>
                <b>${String(card.album.length).padStart(2, '0')}</b>
              </div>
            </div>
            <div class="glare"></div>
          </div>
        </button>
      </div>`;
  }

  function mountTickets(root) {
    root.querySelectorAll('.ticket-stage').forEach((stage) => {
      ParallaxTicket.mount(stage, { onOpen: (id) => openMemory(id) });
    });
  }

  function animateEmptyAlbums() {
    if (window.gsap) gsap.killTweensOf('.empty-album-snow');
    if (reduce || !window.gsap) return;
    gsap.to('.empty-album-snow', {
      y: 10,
      duration: 2.4,
      yoyo: true,
      repeat: -1,
      stagger: 0.18,
      ease: 'sine.inOut',
    });
  }

  function renderAlbums() {
    const items = visibleCards();
    const shared = items.filter(({ card }) => !isMine(card));
    const mine = items.filter(({ card }) => isMine(card));
    if (window.ParallaxTicket) ParallaxTicket.destroyAll();
    $('album-grid').innerHTML = shared.map(ticketMarkup).join('');
    $('my-album-grid').innerHTML = mine.map(ticketMarkup).join('');
    $('my-albums-empty').hidden = mine.length > 0;
    mountTickets($('album-grid'));
    mountTickets($('my-album-grid'));
    animateEmptyAlbums();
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
      ? items.map((item) => `<li><strong>${escapeHtml(item.author)}</strong><span>${escapeHtml(item.text)}</span></li>`).join('')
      : '<li><span>Пока без комментариев</span></li>';
  }

  function renderGrid(card) {
    $('shot-grid').innerHTML = card.album.map((shot, index) => `
      <button type="button" data-shot="${index}" aria-current="${index === state.shotIndex ? 'true' : 'false'}">
        ${mediaMarkup(shot.src, shot.mime, shot.caption || shot.description || '')}
      </button>`).join('');
  }

  function showShot(index, animateCaption) {
    const found = cardById(state.cardId);
    if (!found) return;
    const { card } = found;
    state.shotIndex = Math.max(0, Math.min(index, card.album.length - 1));
    const shot = card.album[state.shotIndex];
    if (!shot) {
      $('shot-caption').textContent = 'В альбоме пока нет снимков';
      $('shot-count').textContent = '0 / 0';
      renderComments(card, null);
      renderReactions(null);
      paintCommentBox();
      paintAlbumUpload();
      return;
    }
    $('shot-caption').textContent = shot.caption || shot.description || card.caption;
    $('shot-count').textContent = `${state.shotIndex + 1} / ${card.album.length}`;
    renderComments(card, shot);
    renderReactions(shot);
    paintCommentBox();
    paintAlbumUpload();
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
      mime: shot.mime || '',
      video: isVideo(shot),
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
    $('deck-empty').hidden = !!card.album.length;
    $('swipe-deck').hidden = !card.album.length;
    if (!card.album.length) {
      if (state.deck) state.deck.setItems([], 0);
      animateEmptyAlbums();
    } else if (!state.deck) {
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
      onOpen(media) {
        if ($('memory').hidden) return;
        const shot = currentShot();
        openLightbox(media.getAttribute('src'), media.getAttribute('alt') || (shot && (shot.caption || shot.description)) || '', shot && shot.mime);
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

  function openLightbox(src, caption, mime) {
    const box = $('lightbox');
    const image = $('lightbox-image');
    const video = $('lightbox-video');
    const videoShot = String(mime || '').startsWith('video/');
    image.hidden = videoShot;
    video.hidden = !videoShot;
    if (videoShot) {
      image.removeAttribute('src');
      video.src = src;
      video.play().catch(() => {});
    } else {
      video.pause();
      video.removeAttribute('src');
      image.src = src;
      image.alt = caption || '';
    }
    $('lightbox-caption').textContent = caption || '';
    box.hidden = false;
    if (!reduce && window.gsap) {
      gsap.fromTo(box, { opacity: 0 }, { opacity: 1, duration: 0.35 });
      gsap.fromTo(videoShot ? '#lightbox-video' : '#lightbox-image', { scale: 0.94, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.4, ease: 'power2.out' });
    }
  }

  function closeLightbox() {
    const video = $('lightbox-video');
    video.pause();
    video.removeAttribute('src');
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
      if (!(state.user && state.user.admin)) return openAuth();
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

  function bindAuth() {
    $('auth-btn').addEventListener('click', async () => {
      await fetch('/api/logout', { method: 'POST' });
      state.user = null;
      state.data = null;
      state.cardId = null;
      openAuth();
      toast('Вы вышли');
    });
    $('auth-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const payload = {
        login: $('auth-login').value,
        password: $('auth-password').value,
      };
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        $('auth-error').hidden = false;
        $('auth-error').textContent = await res.text() || 'Не удалось войти';
        return;
      }
      const data = await res.json();
      state.user = data.user;
      $('auth-password').value = '';
      await enterApp();
      toast('Вы вошли');
    });
    $('account-create').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!(state.user && state.user.admin)) return openAuth();
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: $('account-name').value,
          login: $('account-login').value,
          password: $('account-password').value,
        }),
      });
      if (!res.ok) return toast(await res.text() || 'Не удалось создать аккаунт');
      $('account-create').reset();
      await loadAccounts();
      toast('Аккаунт создан');
    });
    $('comment-hint').addEventListener('click', () => openAuth());
    $('comment-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const shot = currentShot();
      const text = $('comment-text').value.trim();
      if (!state.user) return openAuth('login');
      if (!shot || !text) return;
      const res = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoId: shot.id, text }),
      });
      if (!res.ok) return toast('Не удалось сохранить комментарий');
      const data = await res.json();
      shot.comments = [...(shot.comments || []), data.comment];
      $('comment-text').value = '';
      renderComments(cardById(state.cardId).card, shot);
      toast('Комментарий сохранён');
    });
    $('album-create-btn').addEventListener('click', () => {
      if (!state.user) return openAuth('login');
      openAlbumDialog();
    });
    $('album-dialog-close').addEventListener('click', closeAlbumDialog);
    $('album-dialog').addEventListener('click', (event) => {
      if (event.target === $('album-dialog')) closeAlbumDialog();
    });
    addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !$('album-dialog').hidden) closeAlbumDialog();
    });
    $('album-create').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!state.user) return openAuth('login');
      const title = $('album-title').value.trim();
      const caption = $('album-caption').value.trim();
      const res = await fetch('/api/albums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, caption }),
      });
      if (!res.ok) return toast(await res.text() || 'Не удалось создать альбом');
      const data = await res.json();
      $('album-create').reset();
      closeAlbumDialog();
      await reloadLibrary(data.id);
      toast('Альбом создан');
    });
    $('album-upload').addEventListener('submit', async (event) => {
      event.preventDefault();
      const found = cardById(state.cardId);
      const files = [...$('album-upload-files').files];
      if (!found || !files.length) return;
      try {
        await uploadAlbumPhotos(found.card.id, files);
        $('album-upload').reset();
        await reloadLibrary(found.card.id);
        toast('Файлы добавлены');
      } catch {
        toast('Не удалось загрузить файлы');
      }
    });
  }

  async function boot() {
    paintBokeh();
    if (window.GlowCursor) GlowCursor.start();
    if (window.PointerCollision) PointerCollision.start();
    bindAuth();
    try {
      state.user = await loadUser();
      if (state.user) await enterApp();
      else openAuth();
      $('loader').hidden = true;
    } catch (err) {
      $('loader').innerHTML = '<p>Не удалось открыть библиотеку. Запустите node server.mjs</p>';
      console.error(err);
    }
  }

  boot();
})();
