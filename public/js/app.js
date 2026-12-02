'use strict';

const state = {
  tracks: [],
  byId: new Map(),
  playlists: [],
  query: '',
  filtered: [],
  view: 'tracks',
  ctx: {},
  history: [],
  currentList: [],
  albumGroups: null,
  artistGroups: null,
  musicDir: '',
};

let draggingSeek = false;
let lastPlayingId = null;

/* ---------------- chargement ---------------- */

async function loadLibrary(initial) {
  const data = await api('/api/tracks');
  state.tracks = data.tracks || [];
  state.byId = new Map(state.tracks.map((t) => [t.id, t]));
  state.musicDir = data.musicDir || '';
  const info = document.getElementById('lib-info');
  info.innerHTML = '<strong>' + state.tracks.length + '</strong> morceau' + (state.tracks.length > 1 ? 'x' : '') +
    '<br>' + esc(shortPath(state.musicDir));
  info.title = state.musicDir;
  Player.setLibrary(state.tracks);
  rebuildFilter();
  if (initial) {
    renderView();
  } else {
    renderView();
    toast(state.tracks.length + ' morceaux indexés');
  }
}

function shortPath(p) {
  if (!p) return '';
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 2 ? '…\\' + parts.slice(-2).join('\\') : p;
}

async function loadPlaylists() {
  try {
    const data = await api('/api/playlists');
    state.playlists = data.playlists || [];
  } catch (_) {
    state.playlists = [];
  }
}

function rebuildFilter() {
  const q = normalize(state.query.trim());
  if (!q) {
    state.filtered = state.tracks.slice();
    return;
  }
  const words = q.split(/\s+/).filter(Boolean);
  state.filtered = state.tracks.filter((t) => {
    const hay = normalize(t.title + ' ' + t.artist + ' ' + t.album + ' ' + t.albumArtist + ' ' + t.genre);
    return words.every((w) => hay.indexOf(w) >= 0);
  });
}

function navigate(view, ctx) {
  if (['album', 'artist', 'playlist'].includes(view) || ['album', 'artist', 'playlist'].includes(state.view)) {
    state.history.push({ view: state.view, ctx: state.ctx });
    if (state.history.length > 30) state.history.shift();
  }
  state.view = view;
  state.ctx = ctx || {};
  closeSidebar();
  renderView();
  document.querySelector('.view-wrap').scrollTop = 0;
}

function goBack() {
  const prev = state.history.pop();
  if (prev && prev.view) {
    state.view = prev.view;
    state.ctx = prev.ctx || {};
    renderView();
  } else {
    navigate('tracks');
  }
}

/* ---------------- rendu lecteur ---------------- */

function setCover(el, url, fallbackIcon) {
  if (url) {
    el.style.backgroundImage = 'url("' + url + '")';
    el.innerHTML = '';
  } else {
    el.style.backgroundImage = '';
    el.innerHTML = fallbackIcon || ICON.note;
  }
}

function renderPlayer(s) {
  const mini = document.getElementById('mini');
  const sheet = document.getElementById('sheet');
  const track = s.track;

  if (!track) {
    mini.hidden = true;
    return;
  }
  mini.hidden = false;

  setCover(document.getElementById('mini-cover'), track.cover, ICON.note);
  document.getElementById('mini-title').textContent = track.title;
  document.getElementById('mini-artist').textContent = track.artist + ' · ' + track.album;
  document.getElementById('mini-time').textContent = fmtTime(s.position);

  const dur = s.duration || track.duration || 0;
  const ratio = dur > 0 ? Math.min(1, s.position / dur) : 0;
  document.getElementById('mini-fill').style.width = (ratio * 100).toFixed(2) + '%';

  const playIcon = s.playing ? ICON.pause : ICON.play;
  document.getElementById('mini-play').innerHTML = playIcon;

  if (!sheet.hidden) {
    setCover(document.getElementById('sheet-cover'), track.cover, ICON.disc);
    document.getElementById('sheet-bg').style.backgroundImage = track.cover ? 'url("' + track.cover + '")' : '';
    document.getElementById('sheet-title').textContent = track.title;
    document.getElementById('sheet-artist').textContent = track.artist + ' · ' + track.album;
    document.getElementById('sheet-play').innerHTML = playIcon;
    document.getElementById('t-cur').textContent = fmtTime(s.position);
    document.getElementById('t-dur').textContent = fmtTime(dur);
    if (!draggingSeek) {
      const seek = document.getElementById('seek');
      seek.value = String(Math.round(ratio * 1000));
      seek.style.backgroundSize = (ratio * 100) + '% 100%';
    }
  }

  document.getElementById('btn-shuffle').classList.toggle('on', s.shuffle);
  const rep = document.getElementById('btn-repeat');
  rep.classList.toggle('on', s.repeat !== 'off');
  rep.title = s.repeat === 'off' ? 'Répéter' : s.repeat === 'all' ? 'Répéter tout' : 'Répéter le titre';

  const changed = lastPlayingId !== track.id;
  if (changed) {
    lastPlayingId = track.id;
    if (['tracks', 'album', 'artist', 'playlist', 'queue'].includes(state.view)) renderView();
  } else if (['tracks', 'album', 'artist', 'playlist', 'queue'].includes(state.view)) {
    // met a jour l'etat pause/lecture de l'egaliseur
    const cur = document.querySelector('.track.playing .track-idx');
    if (cur && cur.querySelector('.eq')) {
      cur.querySelector('.eq').classList.toggle('paused', !s.playing);
    }
  }
}

/* ---------------- modale ---------------- */

function openModal(title, bodyHtml, footHtml) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml || '';
  document.getElementById('modal-foot').innerHTML = footHtml || '';
  document.getElementById('modal').hidden = false;
}

function closeModal() {
  document.getElementById('modal').hidden = true;
}

function openAddToPlaylist(trackId) {
  const track = state.byId.get(trackId);
  if (!track) return;
  const choices = state.playlists.map((p) =>
    '<button class="pl-choice" data-pick="' + p.id + '">' +
      '<span class="row-ico square" style="width:34px;height:34px">' + ICON.list + '</span>' +
      '<span>' + esc(p.name) + '</span>' +
      '<em style="color:var(--dim);font-size:12px;font-style:normal">' + p.tracks.length + '</em>' +
    '</button>').join('') || '<div class="empty" style="padding:20px"><p>Aucune playlist.</p></div>';
  openModal('Ajouter à une playlist',
    '<div style="padding:0 6px">' + choices + '</div>' +
    '<div style="padding:10px 6px 4px;display:flex;gap:8px;align-items:center">' +
      '<input class="field" id="new-pl-name" placeholder="Nouvelle playlist..." maxlength="60">' +
    '</div>',
    '<button class="btn" data-act="modal-cancel">Fermer</button>' +
    '<button class="btn btn-primary" data-act="modal-create-pl" data-id="' + trackId + '">Créer et ajouter</button>');

  document.querySelectorAll('[data-pick]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const pl = state.playlists.find((p) => p.id === btn.dataset.pick);
      if (!pl) return;
      if (pl.tracks.includes(trackId)) { toast('Déjà dans « ' + pl.name + ' »'); closeModal(); return; }
      pl.tracks.push(trackId);
      await savePlaylist(pl);
      toast('Ajouté à « ' + pl.name + ' »');
      closeModal();
      if (state.view === 'playlist' || state.view === 'playlists') renderView();
    });
  });
  const input = document.getElementById('new-pl-name');
  if (input) {
    input.focus();
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.querySelector('[data-act="modal-create-pl"]').click();
    });
  }
}

async function savePlaylist(pl) {
  try {
    const res = await api('/api/playlists', { method: 'POST', body: { id: pl.id, name: pl.name, tracks: pl.tracks } });
    if (res && res.playlist) Object.assign(pl, res.playlist);
  } catch (e) {
    toast('Erreur : ' + e.message);
  }
}

async function createPlaylist(name, trackIds) {
  try {
    const res = await api('/api/playlists', { method: 'POST', body: { name: name || 'Ma playlist', tracks: trackIds || [] } });
    state.playlists.push(res.playlist);
    return res.playlist;
  } catch (e) {
    toast('Erreur : ' + e.message);
    return null;
  }
}

async function deletePlaylist(id) {
  const pl = state.playlists.find((p) => p.id === id);
  if (!pl) return;
  if (!confirm('Supprimer la playlist « ' + pl.name + ' » ?')) return;
  try {
    await api('/api/playlists/' + id, { method: 'DELETE' });
    state.playlists = state.playlists.filter((p) => p.id !== id);
    toast('Playlist supprimée');
    if (state.view === 'playlist' && state.ctx.playlistId === id) navigate('playlists');
    else renderView();
  } catch (e) {
    toast('Erreur : ' + e.message);
  }
}

function promptRename(pl) {
  openModal('Renommer la playlist',
    '<div style="padding:4px 8px 8px"><input class="field" id="pl-name" maxlength="60" value="' + esc(pl.name) + '"></div>',
    '<button class="btn" data-act="modal-cancel">Annuler</button>' +
    '<button class="btn btn-primary" data-act="modal-rename" data-id="' + pl.id + '">Renommer</button>');
  const input = document.getElementById('pl-name');
  input.focus();
  input.select();
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.querySelector('[data-act="modal-rename"]').click();
  });
}

/* ---------------- barre de progression du scan ---------------- */

function paintScan(p) {
  const hud = $('#scan-hud');
  const fill = $('#scan-fill');
  const count = $('#scan-count');
  const total = Number(p.total) || 0;
  const done = Math.min(Number(p.done) || 0, total || Infinity);
  const ratio = total > 0 ? done / total : (p.scanning ? 0 : 1);
  hud.classList.toggle('indeterminate', total === 0 && !!p.scanning);
  fill.style.width = (ratio * 100).toFixed(1) + '%';
  if (total > 0) {
    count.textContent = done + ' / ' + total + ' · ' + Math.round(ratio * 100) + ' %';
  } else {
    count.textContent = p.scanning ? '' : 'terminé';
  }
  $('#scan-label').textContent = p.scanning
    ? 'Analyse de la bibliothèque…'
    : 'Analyse terminée · ' + (p.count || 0) + ' morceau' + ((p.count || 0) > 1 ? 'x' : '');
}

// Affiche la barre et la tient a jour jusqu'a l'appel de stop().
function watchScan() {
  const hud = $('#scan-hud');
  hud.hidden = false;
  paintScan({ scanning: true, done: 0, total: 0 });
  let stopped = false;
  let timer = null;
  const tick = async () => {
    if (stopped) return;
    try {
      paintScan(await api('/api/status'));
    } catch (_) { /* serveur occupe : on retentera */ }
    if (!stopped) timer = setTimeout(tick, 300);
  };
  tick();
  return function stop() {
    stopped = true;
    clearTimeout(timer);
    setTimeout(() => { hud.hidden = true; hud.classList.remove('indeterminate'); }, 900);
  };
}

/* ---------------- installation (PWA) ---------------- */

let installEvent = null;
let swState = 'unsupported'; // unsupported | pending | ok | error

function secureContext() {
  const h = location.hostname;
  return location.protocol === 'https:' || h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

function isStandalone() {
  try {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    if (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches) return true;
  } catch (_) { /* matchMedia absent */ }
  return navigator.standalone === true; // iOS
}

function isIos() {
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
}

function showInstallButton() {
  if (isStandalone()) return;
  const btn = $('#btn-install');
  if (btn) btn.hidden = false;
}

function hideInstallButton() {
  const btn = $('#btn-install');
  if (btn) btn.hidden = true;
}

// Safari iOS n'implemente pas beforeinstallprompt : on explique le geste.
// Resume du certificat, affiche dans la fenetre d'installation.
function certLine(cert, withLink) {
  const tail = withLink ? ' · <a href="/cert.pem" download>télécharger</a>' : '';
  if (!cert) return '';
  if (!cert.ok) {
    return '<div class="cert-state">Aucun certificat trouvé : <code>npm run cert</code></div>';
  }
  const fp = String(cert.fingerprint || '').split(':').slice(-2).join(':');
  const days = Number(cert.daysLeft);
  if (!(days >= 0)) {
    return '<div class="cert-state warn">Certificat <b>expiré</b> depuis ' + Math.abs(days) +
      ' jour(s) : relance <code>npm run cert</code> puis réinstalle-le sur le téléphone.</div>';
  }
  const warn = days < 30 ? ' warn' : '';
  return '<div class="cert-state' + warn + '">Certificat valable encore <b>' + days + ' jour' +
    (days > 1 ? 's' : '') + '</b> · empreinte …' + fp + tail + '</div>';
}

// Le diagnostic en tete indique pourquoi l'invite native ne vient pas.
function installDiagnostic(cert) {
  const note = (html) => '<div class="install-note">' + html + '</div>';
  // dans le cas « service worker refuse », un gros bouton de telechargement suffit
  const withCert = (html) => note(html + certLine(cert, swState !== 'error'));
  if (!secureContext()) {
    return note('<b>Page ouverte en HTTP.</b> L\'installation native exige HTTPS : ' +
      'lance <code>npm run cert</code> puis <code>npm run start:https</code>, et rouvre l\'app ' +
      'en <b>https://</b> (adresse affichée au démarrage du serveur).' + certLine(cert, true));
  }
  if (swState === 'error') {
    return withCert('<b>Le navigateur a refusé le service worker.</b> C\'est presque toujours le ' +
      'certificat auto-signé qui n\'est pas approuvé : télécharge-le et installe-le comme ' +
      'certificat d\'autorité (Android : Paramètres → Sécurité → Installer un certificat → ' +
      'Certificat CA ; iOS : ouvre le fichier puis active la confiance dans Réglages).' +
      '<br><a class="cert-link" href="/cert.pem" download>Télécharger cert.pem</a>');
  }
  if (swState === 'pending') {
    return withCert('Mise en place du service worker… recharge la page dans un instant.');
  }
  if (swState === 'ok') {
    return withCert('Le service worker est actif, mais le navigateur n\'a pas encore proposé ' +
      'l\'installation : utilise l\'icône d\'installation de la barre d\'adresse, ou le menu ' +
      '⋮ → <b>Installer</b>.');
  }
  return withCert('Ce navigateur ne gère pas l\'installation automatique : utilise son menu ' +
    '(⋮ → <b>Installer l\'application</b> / <b>Ajouter à l\'écran d\'accueil</b>).');
}

async function openInstallHelp() {
  let cert = null;
  try {
    const diag = await api('/api/diagnostic');
    cert = (diag && diag.cert) || null;
  } catch (_) {
    // serveur ancien ou injoignable : on reessaie avec /api/status
    try {
      const st = await api('/api/status');
      cert = (st && st.cert) || null;
    } catch (_) { /* diagnostic sans certificat */ }
  }
  const step = (n, html) =>
    '<div class="install-step"><span class="install-num">' + n + '</span><span>' + html + '</span></div>';
  openModal('Installer Walkman',
    installDiagnostic(cert) +
    '<div style="padding:2px 8px 4px">' +
      (isIos()
        ? step(1, 'Ouvre le menu <b>Partager</b> de Safari (le carré avec une flèche).') +
          step(2, 'Choisis <b>Sur l\'écran d\'accueil</b>.') +
          step(3, 'Valide avec <b>Ajouter</b> : Walkman apparaît comme une app.') +
          step(4, 'Lance-le depuis l\'écran d\'accueil : il s\'ouvre en plein écran, sans barre d\'adresse.')
        : step(1, 'Ouvre le menu du navigateur (⋮ ou …).') +
          step(2, 'Choisis <b>Installer l\'application</b> ou <b>Ajouter à l\'écran d\'accueil</b>.') +
          step(3, 'Walkman s\'ouvre alors comme une application, sans barre d\'adresse.')) +
    '</div>',
    '<button class="btn btn-primary" data-act="modal-cancel">Compris</button>');
}

function bindInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e;
    showInstallButton();
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    hideInstallButton();
    toast('Walkman est installé');
  });

  const btn = $('#btn-install');
  if (btn) {
    btn.addEventListener('click', async () => {
      if (!installEvent) { openInstallHelp(); return; }
      const prompt = installEvent;
      installEvent = null;
      hideInstallButton();
      try {
        prompt.prompt();
        const choice = await prompt.userChoice;
        if (choice && choice.outcome === 'accepted') toast('Installation en cours…');
        else showInstallButton();
      } catch (_) {
        openInstallHelp();
      }
    });
  }

  // sur iOS, pas d'evenement : on propose l'aide directement
  if (isIos() && !isStandalone()) showInstallButton();
}

/* ---------------- evenements ---------------- */

function openSheet() {
  const track = Player.current();
  if (!track) return;
  document.getElementById('sheet').hidden = false;
  renderPlayer(Player.state());
}

function closeSheet() {
  document.getElementById('sheet').hidden = true;
}

function openSidebar() { document.getElementById('sidebar').classList.add('open'); }
function closeSidebar() { document.getElementById('sidebar').classList.remove('open'); }

function handleAction(el, event) {
  const act = el.dataset.act;
  switch (act) {
    case 'play-all':
      if (!state.currentList.length) return;
      Player.playList(state.currentList);
      break;
    case 'shuffle-all':
      if (!Player.getShuffle()) Player.toggleShuffle();
      Player.playList(state.currentList);
      toast('Lecture aléatoire');
      break;
    case 'open-album':
      navigate('album', { album: el.dataset.album, artist: el.dataset.artist });
      break;
    case 'play-album': {
      const g = (state.albumGroups || [])[Number(el.dataset.i)];
      if (g) Player.playList(g.tracks.map((t) => t.id));
      break;
    }
    case 'play-album-now': {
      const g = (state.albumGroups || []).find((x) => x.album === state.ctx.album && x.artist === state.ctx.artist);
      if (g) Player.playList(g.tracks.map((t) => t.id));
      break;
    }
    case 'open-artist':
      navigate('artist', { artist: el.dataset.name });
      break;
    case 'play-artist': {
      event.stopPropagation();
      const g = (state.artistGroups || []).find((x) => x.name === el.dataset.name);
      if (g) Player.playList(g.tracks.map((t) => t.id));
      break;
    }
    case 'open-playlist':
      navigate('playlist', { playlistId: el.dataset.id });
      break;
    case 'play-playlist': {
      event.stopPropagation();
      const pl = state.playlists.find((p) => p.id === el.dataset.id);
      if (pl && pl.tracks.length) Player.playList(pl.tracks);
      else toast('Playlist vide');
      break;
    }
    case 'delete-playlist':
      event.stopPropagation();
      deletePlaylist(el.dataset.id);
      break;
    case 'rename-playlist': {
      const pl = state.playlists.find((p) => p.id === el.dataset.id);
      if (pl) promptRename(pl);
      break;
    }
    case 'new-playlist':
      openModal('Nouvelle playlist',
        '<div style="padding:4px 8px 8px"><input class="field" id="pl-name" placeholder="Nom de la playlist" maxlength="60"></div>',
        '<button class="btn" data-act="modal-cancel">Annuler</button>' +
        '<button class="btn btn-primary" data-act="modal-new-pl">Créer</button>');
      document.getElementById('pl-name').focus();
      break;
    case 'back':
      goBack();
      break;
    case 'pl':
      event.stopPropagation();
      openAddToPlaylist(el.dataset.id);
      break;
    case 'clear-queue':
      Player.clearQueue();
      renderView();
      break;
    case 'modal-cancel':
      closeModal();
      break;
    case 'modal-create-pl': {
      const input = document.getElementById('new-pl-name');
      const name = input ? input.value.trim() : '';
      if (!name) { toast('Donne un nom à la playlist'); return; }
      createPlaylist(name, [el.dataset.id]).then((pl) => {
        if (pl) toast('Ajouté à « ' + pl.name + ' »');
        closeModal();
        if (state.view === 'playlist' || state.view === 'playlists') renderView();
      });
      break;
    }
    case 'modal-new-pl': {
      const input = document.getElementById('pl-name');
      const name = input ? input.value.trim() : '';
      if (!name) { toast('Donne un nom à la playlist'); return; }
      createPlaylist(name, []).then((pl) => {
        closeModal();
        if (pl) navigate('playlist', { playlistId: pl.id });
        else renderView();
      });
      break;
    }
    case 'modal-rename': {
      const pl = state.playlists.find((p) => p.id === el.dataset.id);
      const input = document.getElementById('pl-name');
      if (pl && input && input.value.trim()) {
        pl.name = input.value.trim().slice(0, 60);
        savePlaylist(pl).then(() => { closeModal(); renderView(); toast('Playlist renommée'); });
      } else {
        closeModal();
      }
      break;
    }
    default:
      break;
  }
}

function bindEvents() {
  // navigation
  document.querySelectorAll('.side-item').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.view));
  });

  $('#btn-menu').addEventListener('click', () => {
    const sb = document.getElementById('sidebar');
    sb.classList.toggle('open');
  });

  // recherche
  const search = document.getElementById('search');
  const clearBtn = document.getElementById('search-clear');
  let searchTimer = null;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const val = search.value;
    clearBtn.hidden = !val;
    searchTimer = setTimeout(() => {
      state.query = val;
      rebuildFilter();
      if (!['tracks', 'albums', 'artists'].includes(state.view)) {
        state.view = 'tracks';
        state.ctx = {};
      }
      renderView();
    }, 130);
  });
  clearBtn.addEventListener('click', () => {
    search.value = '';
    clearBtn.hidden = true;
    state.query = '';
    rebuildFilter();
    renderView();
    search.focus();
  });

  // rescan
  $('#btn-rescan').addEventListener('click', async () => {
    const btn = $('#btn-rescan');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.style.opacity = '0.5';
    const stopWatch = watchScan();
    try {
      const res = await api('/api/scan', { method: 'POST' });
      await loadLibrary(false);
      toast(res.count + ' morceaux indexés');
    } catch (e) {
      toast('Erreur : ' + e.message);
    } finally {
      stopWatch();
      btn.disabled = false;
      btn.style.opacity = '';
    }
  });

  // clic dans la vue
  $('#view').addEventListener('click', (e) => {
    const actEl = e.target.closest('[data-act]');
    if (actEl) { handleAction(actEl, e); return; }
    const row = e.target.closest('.track');
    if (row && row.dataset.id) {
      Player.playList(state.currentList, row.dataset.id);
    }
    const rowEl = e.target.closest('.row');
    if (rowEl && !actEl && rowEl.dataset.act) handleAction(rowEl, e);
  });

  // mini lecteur
  $('#mini-play').addEventListener('click', () => Player.toggle());
  $('#mini-next').addEventListener('click', () => Player.next());
  $('#mini-prev').addEventListener('click', () => Player.prev());
  $('#mini-expand').addEventListener('click', openSheet);
  $('#mini-meta').addEventListener('click', openSheet);
  $('#mini-cover').addEventListener('click', openSheet);

  // plein ecran
  $('#sheet-close').addEventListener('click', closeSheet);
  $('#sheet-play').addEventListener('click', () => Player.toggle());
  $('#sheet-next').addEventListener('click', () => Player.next());
  $('#sheet-prev').addEventListener('click', () => Player.prev());
  $('#btn-shuffle').addEventListener('click', () => {
    const on = Player.toggleShuffle();
    toast(on ? 'Aléatoire activé' : 'Aléatoire désactivé');
  });
  $('#btn-repeat').addEventListener('click', () => {
    const mode = Player.cycleRepeat();
    toast(mode === 'off' ? 'Répétition désactivée' : mode === 'all' ? 'Répéter tout' : 'Répéter le titre');
  });
  $('#sheet-more').addEventListener('click', () => {
    const t = Player.current();
    if (t) openAddToPlaylist(t.id);
  });
  $('#volume').addEventListener('input', (e) => Player.setVolume(Number(e.target.value) / 100));

  const seek = document.getElementById('seek');
  seek.addEventListener('input', () => {
    draggingSeek = true;
    const st = Player.state();
    const dur = st.duration || 0;
    document.getElementById('t-cur').textContent = fmtTime(dur * (Number(seek.value) / 1000));
    seek.style.backgroundSize = (Number(seek.value) / 10) + '% 100%';
  });
  seek.addEventListener('change', () => {
    Player.seekRatio(Number(seek.value) / 1000);
    draggingSeek = false;
  });

  // modale
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  $('#modal-foot').addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (el) handleAction(el, e);
  });

  // clavier
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (e.code === 'Space') { e.preventDefault(); Player.toggle(); }
    else if (e.code === 'ArrowRight' && e.shiftKey) { e.preventDefault(); Player.next(); }
    else if (e.code === 'ArrowLeft' && e.shiftKey) { e.preventDefault(); Player.prev(); }
    else if (e.code === 'Escape') { closeModal(); closeSheet(); closeSidebar(); }
    else if (e.key === '/') { e.preventDefault(); document.getElementById('search').focus(); }
  });

  document.addEventListener('click', (e) => {
    const sb = document.getElementById('sidebar');
    if (sb.classList.contains('open') && !e.target.closest('#sidebar') && !e.target.closest('#btn-menu')) closeSidebar();
  });
}

/* ---------------- demarrage ---------------- */

async function boot() {
  bindEvents();
  bindInstall();
  Player.on(renderPlayer);
  document.getElementById('volume').value = String(Math.round(store.get('volume', 1) * 100));
  try {
    await loadPlaylists();
    await loadLibrary(true);
  } catch (e) {
    document.getElementById('view').innerHTML =
      '<div class="empty"><h3>Impossible de joindre le serveur</h3><p>' + esc(e.message) + '</p>' +
      '<p>Lance <code>node server.js</code> sur ton PC puis recharge la page.</p></div>';
  }
}

if ('serviceWorker' in navigator) {
  if (secureContext()) {
    swState = 'pending';
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js')
        .then(() => { swState = 'ok'; })
        .catch(() => { swState = 'error'; });
    });
  }
} else {
  swState = 'unsupported';
}

boot();
