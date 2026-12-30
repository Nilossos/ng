export function parseJson(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

export function photoUrl(photo) {
  return `/api/photo/${encodeURIComponent(photo.id)}`;
}

function groupBy(rows, key) {
  const map = new Map();
  rows.forEach((row) => {
    const id = row[key];
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  });
  return map;
}

export function assembleLibrary({ greeting, themes, albums, photos, comments, quotes }) {
  const albumsByTheme = groupBy(albums, 'theme_id');
  const photosByAlbum = groupBy(photos, 'album_id');
  const commentsByPhoto = groupBy(comments, 'photo_id');

  return {
    greeting: greeting || {},
    themes: themes.map((theme) => ({
      id: theme.id,
      title: theme.title,
      kicker: theme.kicker,
      blurb: theme.blurb,
      accent: theme.accent,
      cards: (albumsByTheme.get(theme.id) || []).map((album) => {
        const albumPhotos = photosByAlbum.get(album.id) || [];
        const preview = albumPhotos.find((photo) => photo.id === album.preview_photo_id) || albumPhotos[0];
        return {
          id: album.id,
          title: album.title,
          preview: preview ? photoUrl(preview) : '',
          previewMime: preview ? (preview.mime || '') : '',
          caption: album.caption,
          ownerId: album.owner_id || '',
          ownerName: album.owner_name || '',
          tags: parseJson(album.tags, []),
          people: parseJson(album.people, []),
          day: album.day,
          note: album.note,
          story: parseJson(album.story, []),
          album: albumPhotos.map((photo) => ({
            id: photo.id,
            src: photoUrl(photo),
            localSrc: photo.local_src || '',
            driveFileId: photo.drive_file_id || '',
            mime: photo.mime || '',
            caption: photo.caption || '',
            description: photo.description || '',
            liked: !!photo.liked,
            reactions: {
              like: photo.like_count,
              warm: photo.warm_count,
              remember: photo.remember_count,
            },
            comments: (commentsByPhoto.get(photo.id) || []).map((comment) => ({
              author: comment.author,
              text: comment.text,
              userId: comment.user_id || '',
            })),
          })),
        };
      }),
    })),
    quotes: quotes.map((quote) => ({ text: quote.text, note: quote.note })),
  };
}

export function flattenLibrary(data) {
  const themes = [];
  const albums = [];
  const photos = [];
  const comments = [];
  const quotes = [];

  (data.themes || []).forEach((theme, themeIndex) => {
    themes.push({
      id: theme.id,
      title: theme.title || '',
      kicker: theme.kicker || '',
      blurb: theme.blurb || '',
      accent: theme.accent || '',
      sort_order: themeIndex,
    });

    (theme.cards || []).forEach((card, cardIndex) => {
      const album = card.album || [];
      albums.push({
        id: card.id,
        theme_id: theme.id,
        title: card.title || '',
        caption: card.caption || '',
        owner_id: card.ownerId || '',
        owner_name: card.ownerName || '',
        preview_photo_id: album[0]?.id || null,
        tags: JSON.stringify(card.tags || []),
        people: JSON.stringify(card.people || []),
        day: card.day || '',
        note: card.note || '',
        story: JSON.stringify(card.story || []),
        sort_order: cardIndex,
      });

      album.forEach((shot, shotIndex) => {
        const fallback = shotIndex === 0 ? (card.reactions || {}) : {};
        const reactions = shot.reactions || fallback;
        const rawSrc = shot.localSrc || shot.src || '';
        const localSrc = rawSrc.startsWith('/api/photo/') ? '' : rawSrc;
        photos.push({
          id: shot.id,
          album_id: card.id,
          local_src: localSrc,
          drive_file_id: shot.driveFileId || null,
          mime: shot.mime || '',
          caption: shot.caption || '',
          description: shot.description || shot.caption || '',
          like_count: Number(reactions.like || 0),
          liked: shot.liked || (shotIndex === 0 && card.liked) ? 1 : 0,
          warm_count: Number(reactions.warm || 0),
          remember_count: Number(reactions.remember || 0),
          sort_order: shotIndex,
        });

        const shotComments = (shot.comments && shot.comments.length)
          ? shot.comments
          : (shotIndex === 0 ? (card.comments || []) : []);
        shotComments.forEach((comment, commentIndex) => {
          comments.push({
            photo_id: shot.id,
            user_id: comment.userId || '',
            author: comment.author || 'Гость',
            text: comment.text || '',
            sort_order: commentIndex,
          });
        });
      });
    });
  });

  (data.quotes || []).forEach((quote, index) => {
    quotes.push({
      text: quote.text || '',
      note: quote.note || '',
      sort_order: index,
    });
  });

  return {
    greeting: data.greeting || {},
    themes,
    albums,
    photos,
    comments,
    quotes,
  };
}

export function drawingFromRow(row) {
  return {
    id: row.id,
    cols: row.cols,
    rows: row.rows,
    cell: row.cell,
    gap: row.gap,
    duration: row.duration,
    strokes: parseJson(row.strokes, []),
  };
}
