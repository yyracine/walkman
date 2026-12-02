'use strict';

// Rendu des differentes vues (retourne du HTML).

function trackRow(track, i, opts) {
  const playing = Player.current() && Player.current().id === track.id;
  const o = opts || {};
  return '' +
    '<div class="track' + (playing ? ' playing' : '') + '" data-id="' + track.id + '">' +
      '<div class="track-idx">' + (playing ? eqBars($('#audio').paused) : (o.number ? esc(o.number) : i + 1)) + '</div>' +
      '<div class="t-cover" style="' + coverStyle(track.cover) + '">' + (track.cover ? '' : ICON.note) + '</div>' +
      '<div class="t-main">' +
        '<div class="t-title">' + esc(track.title) + '</div>' +
        '<div class="t-sub">' + esc(track.artist) + (o.hideAlbum ? '' : ' · ' + esc(track.album)) + '</div>' +
      '</div>' +
      (o.hideAlbumCol ? '' : '<div class="t-album">' + esc(track.album) + '</div>') +
      '<div class="t-dur">' + (track.duration ? fmtTime(track.duration) : '—') + '</div>' +
      '<div class="t-actions">' +
        '<button class="icon-btn sm" data-act="pl" data-id="' + track.id + '" title="Ajouter à une playlist">' + ICON.plus + '</button>' +
      '</div>' +
    '</div>';
}

function trackList(tracks, opts) {
  if (!tracks.length) return '<div class="empty"><p>Aucun morceau ici.</p></div>';
  return '<div class="tracks">' + tracks.map((t, i) => trackRow(t, i, opts)).join('') + '</div>';
}

function viewTracks() {
  const list = state.filtered;
  const ids = list.map((t) => t.id);
  state.currentList = ids;
  const head = '<div class="view-head">' +
      '<div>' +
        '<h1 class="view-title">' + (state.query ? 'Résultats' : 'Morceaux') + '</h1>' +
        '<p class="view-sub">' + list.length + ' morceau' + (list.length > 1 ? 'x' : '') +
          (state.query ? ' pour « ' + esc(state.query) + ' »' : ' dans la bibliothèque') + '</p>' +
      '</div>' +
      '<div style="display:flex;gap:8px">' +
        '<button class="btn btn-primary" data-act="play-all">' + ICON.play + ' Lecture</button>' +
        '<button class="btn" data-act="shuffle-all">' + ICON.list + ' Aléatoire</button>' +
      '</div>' +
    '</div>';
  if (!list.length) {
    return head + emptyLibrary();
  }
  return head + trackList(list);
}

function emptyLibrary() {
  return '<div class="empty">' +
    '<h3>Ta bibliothèque est vide</h3>' +
    '<p>Walkman lit les fichiers audio présents sur ton PC.</p>' +
    '<p>Indique un dossier au démarrage : <code>node server.js "D:\\Ma Musique"</code></p>' +
    '<p>puis clique sur <strong>Réanalyser</strong> en haut à droite.</p>' +
    '</div>';
}

function albumGroups() {
  const map = new Map();
  for (const t of state.filtered) {
    const key = t.albumArtist + '\u0000' + t.album;
    if (!map.has(key)) {
      map.set(key, { album: t.album, artist: t.albumArtist, tracks: [], cover: null });
    }
    const g = map.get(key);
    g.tracks.push(t);
    if (!g.cover && t.cover) g.cover = t.cover;
  }
  const groups = Array.from(map.values());
  for (const g of groups) {
    g.tracks.sort((a, b) => (Number(a.track) || 9999) - (Number(b.track) || 9999) || a.title.localeCompare(b.title, 'fr'));
    g.duration = g.tracks.reduce((s, t) => s + (t.duration || 0), 0);
  }
  groups.sort((a, b) => a.artist.localeCompare(b.artist, 'fr') || a.album.localeCompare(b.album, 'fr'));
  return groups;
}

function coverHtml(url, fallback) {
  return '<div class="card-cover" style="' + coverStyle(url) + '">' + (url ? '' : (fallback || ICON.disc)) + '</div>';
}

function viewAlbums() {
  const groups = albumGroups();
  const head = '<div class="view-head"><div>' +
    '<h1 class="view-title">Albums</h1>' +
    '<p class="view-sub">' + groups.length + ' album' + (groups.length > 1 ? 's' : '') + '</p>' +
    '</div></div>';
  if (!groups.length) return head + '<div class="empty"><p>Aucun album.</p></div>';
  const cards = groups.map((g, i) =>
    '<div class="card" data-act="open-album" data-album="' + esc(g.album) + '" data-artist="' + esc(g.artist) + '">' +
      '<div style="position:relative">' + coverHtml(g.cover) +
        '<button class="card-play" data-act="play-album" data-i="' + i + '">' + ICON.play + '</button>' +
      '</div>' +
      '<div class="card-title">' + esc(g.album) + '</div>' +
      '<div class="card-sub">' + esc(g.artist) + ' · ' + g.tracks.length + ' titre' + (g.tracks.length > 1 ? 's' : '') + '</div>' +
    '</div>').join('');
  state.albumGroups = groups;
  return head + '<div class="grid">' + cards + '</div>';
}

function viewAlbum() {
  const g = (state.albumGroups || albumGroups()).find(
    (x) => x.album === state.ctx.album && x.artist === state.ctx.artist);
  state.currentList = g ? g.tracks.map((t) => t.id) : [];
  if (!g) return '<div class="empty"><p>Album introuvable.</p></div>';
  return '<div class="view-head">' +
      '<div style="display:flex;align-items:center;gap:16px;min-width:0">' +
        '<button class="icon-btn" data-act="back" title="Retour">' + ICON.back + '</button>' +
        '<div style="width:78px;height:78px;border-radius:12px;flex:0 0 auto;background-size:cover;background-position:center;' +
          coverStyle(g.cover) + ';display:flex;align-items:center;justify-content:center;color:var(--dim);border:1px solid var(--line)">' +
          (g.cover ? '' : ICON.disc) + '</div>' +
        '<div style="min-width:0">' +
          '<h1 class="view-title" style="font-size:23px">' + esc(g.album) + '</h1>' +
          '<p class="view-sub">' + esc(g.artist) + ' · ' + g.tracks.length + ' titre' + (g.tracks.length > 1 ? 's' : '') +
            ' · ' + fmtTime(g.duration) + '</p>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:8px">' +
        '<button class="btn btn-primary" data-act="play-album-now">' + ICON.play + ' Lecture</button>' +
      '</div>' +
    '</div>' + trackList(g.tracks, { hideAlbum: true, hideAlbumCol: true });
}

function artistGroups() {
  const map = new Map();
  for (const t of state.filtered) {
    const name = t.artist || 'Artiste inconnu';
    if (!map.has(name)) map.set(name, { name, tracks: [], albums: new Set(), cover: null });
    const g = map.get(name);
    g.tracks.push(t);
    g.albums.add(t.album);
    if (!g.cover && t.cover) g.cover = t.cover;
  }
  const list = Array.from(map.values());
  list.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  return list;
}

function viewArtists() {
  const groups = artistGroups();
  state.artistGroups = groups;
  const head = '<div class="view-head"><div>' +
    '<h1 class="view-title">Artistes</h1>' +
    '<p class="view-sub">' + groups.length + ' artiste' + (groups.length > 1 ? 's' : '') + '</p>' +
    '</div></div>';
  if (!groups.length) return head + '<div class="empty"><p>Aucun artiste.</p></div>';
  const rows = groups.map((g) =>
    '<div class="row" data-act="open-artist" data-name="' + esc(g.name) + '">' +
      '<div class="row-ico"' + (g.cover ? ' style="' + coverStyle(g.cover) + ';background-size:cover;color:transparent"' : '') + '>' +
        (g.cover ? '' : ICON.artist) + '</div>' +
      '<div class="row-main">' +
        '<div class="row-title">' + esc(g.name) + '</div>' +
        '<div class="row-sub">' + g.albums.size + ' album' + (g.albums.size > 1 ? 's' : '') + ' · ' + g.tracks.length + ' titre' + (g.tracks.length > 1 ? 's' : '') + '</div>' +
      '</div>' +
      '<div class="row-actions"><button class="icon-btn sm" data-act="play-artist" data-name="' + esc(g.name) + '" title="Lire">' + ICON.play + '</button></div>' +
    '</div>').join('');
  return head + '<div class="rows">' + rows + '</div>';
}

function viewArtist() {
  const g = (state.artistGroups || artistGroups()).find((x) => x.name === state.ctx.artist);
  if (!g) return '<div class="empty"><p>Artiste introuvable.</p></div>';
  const tracks = g.tracks.slice().sort((a, b) =>
    a.album.localeCompare(b.album, 'fr') || (Number(a.track) || 0) - (Number(b.track) || 0));
  state.currentList = tracks.map((t) => t.id);
  return '<div class="view-head">' +
      '<div style="display:flex;align-items:center;gap:12px;min-width:0">' +
        '<button class="icon-btn" data-act="back" title="Retour">' + ICON.back + '</button>' +
        '<div style="min-width:0"><h1 class="view-title" style="font-size:23px">' + esc(g.name) + '</h1>' +
        '<p class="view-sub">' + g.albums.size + ' album' + (g.albums.size > 1 ? 's' : '') + ' · ' + tracks.length + ' titre' + (tracks.length > 1 ? 's' : '') + '</p></div>' +
      '</div>' +
      '<button class="btn btn-primary" data-act="play-all">' + ICON.play + ' Lecture</button>' +
    '</div>' + trackList(tracks);
}

function viewPlaylists() {
  const head = '<div class="view-head"><div>' +
    '<h1 class="view-title">Playlists</h1>' +
    '<p class="view-sub">' + state.playlists.length + ' playlist' + (state.playlists.length > 1 ? 's' : '') + '</p>' +
    '</div><button class="btn btn-primary" data-act="new-playlist">' + ICON.plus + ' Nouvelle</button></div>';
  if (!state.playlists.length) {
    return head + '<div class="empty"><p>Aucune playlist pour le moment.</p><p>Crée-en une, puis ajoute des morceaux avec le bouton <strong>+</strong> à droite de chaque titre.</p></div>';
  }
  const rows = state.playlists.map((p) =>
    '<div class="row" data-act="open-playlist" data-id="' + p.id + '">' +
      '<div class="row-ico square">' + ICON.list + '</div>' +
      '<div class="row-main">' +
        '<div class="row-title">' + esc(p.name) + '</div>' +
        '<div class="row-sub">' + p.tracks.length + ' morceau' + (p.tracks.length > 1 ? 'x' : '') + '</div>' +
      '</div>' +
      '<div class="row-actions">' +
        '<button class="icon-btn sm" data-act="play-playlist" data-id="' + p.id + '" title="Lire">' + ICON.play + '</button>' +
        '<button class="icon-btn sm" data-act="delete-playlist" data-id="' + p.id + '" title="Supprimer">' + ICON.trash + '</button>' +
      '</div>' +
    '</div>').join('');
  return head + '<div class="rows">' + rows + '</div>';
}

function viewPlaylist() {
  const pl = state.playlists.find((p) => p.id === state.ctx.playlistId);
  if (!pl) return '<div class="empty"><p>Playlist introuvable.</p></div>';
  const tracks = pl.tracks.map((id) => state.byId.get(id)).filter(Boolean);
  state.currentList = tracks.map((t) => t.id);
  return '<div class="view-head">' +
      '<div style="display:flex;align-items:center;gap:12px;min-width:0">' +
        '<button class="icon-btn" data-act="back" title="Retour">' + ICON.back + '</button>' +
        '<div style="min-width:0"><h1 class="view-title" style="font-size:23px">' + esc(pl.name) + '</h1>' +
        '<p class="view-sub">' + tracks.length + ' morceau' + (tracks.length > 1 ? 'x' : '') + '</p></div>' +
      '</div>' +
      '<div style="display:flex;gap:8px">' +
        '<button class="btn btn-primary" data-act="play-all">' + ICON.play + ' Lecture</button>' +
        '<button class="btn" data-act="rename-playlist" data-id="' + pl.id + '">' + ICON.edit + ' Renommer</button>' +
      '</div>' +
    '</div>' +
    (tracks.length ? trackList(tracks) :
      '<div class="empty"><p>Cette playlist est vide.</p><p>Ouvre <strong>Morceaux</strong> et clique sur <strong>+</strong> à droite d\'un titre.</p></div>');
}

function viewQueue() {
  const st = Player.state();
  const tracks = st.queue.map((id) => state.byId.get(id)).filter(Boolean);
  state.currentList = st.queue.slice();
  const head = '<div class="view-head"><div>' +
    '<h1 class="view-title">File d\'attente</h1>' +
    '<p class="view-sub">' + tracks.length + ' morceau' + (tracks.length > 1 ? 'x' : '') + '</p>' +
    '</div>' + (tracks.length ? '<button class="btn danger" data-act="clear-queue">' + ICON.trash + ' Vider</button>' : '') + '</div>';
  if (!tracks.length) return head + '<div class="empty"><p>La file est vide.</p></div>';
  const rows = tracks.map((t, i) => trackRow(t, i, { number: (i + 1) === st.index + 1 ? '▶' : String(i + 1) })).join('');
  return head + '<div class="tracks">' + rows + '</div>';
}

function renderView() {
  const v = state.view;
  let html = '';
  if (v === 'tracks') html = viewTracks();
  else if (v === 'albums') html = viewAlbums();
  else if (v === 'album') html = viewAlbum();
  else if (v === 'artists') html = viewArtists();
  else if (v === 'artist') html = viewArtist();
  else if (v === 'playlists') html = viewPlaylists();
  else if (v === 'playlist') html = viewPlaylist();
  else if (v === 'queue') html = viewQueue();
  $('#view').innerHTML = html;
  $$('.side-item').forEach((b) => {
    const target = b.dataset.view;
    const active = target === state.view || (target === 'albums' && state.view === 'album') ||
      (target === 'artists' && state.view === 'artist') || (target === 'playlists' && state.view === 'playlist');
    b.classList.toggle('active', active);
  });
}
