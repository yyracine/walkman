'use strict';

// Lecteur audio : file d'attente, aleatoire, repetition, media session.
const Player = (function () {
  const audio = document.getElementById('audio');
  const listeners = [];
  let byId = new Map();
  let queue = [];
  let index = -1;
  let shuffle = store.get('shuffle', false);
  let repeat = store.get('repeat', 'off'); // off | all | one
  let order = null;
  let orderPos = 0;
  let lastErrorCount = 0;

  function emit() {
    const state = snapshot();
    listeners.forEach((fn) => { try { fn(state); } catch (e) { console.error(e); } });
  }

  function snapshot() {
    return {
      queue: queue.slice(),
      index,
      track: current(),
      playing: !audio.paused && !audio.ended && !!audio.src,
      position: audio.currentTime || 0,
      duration: audio.duration || (current() ? current().duration : 0) || 0,
      shuffle,
      repeat,
      volume: audio.volume,
      upcoming: upcomingIds(),
    };
  }

  function upcomingIds() {
    const out = [];
    const idxs = shuffle ? order.slice(orderPos + 1) : queue.map((_, i) => i).slice(index + 1);
    for (const i of idxs) if (queue[i]) out.push(queue[i]);
    return out;
  }

  function current() {
    return queue[index] ? byId.get(queue[index]) || null : null;
  }

  function buildOrder(from) {
    const rest = queue.map((_, i) => i).filter((i) => i !== from);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = rest[i]; rest[i] = rest[j]; rest[j] = tmp;
    }
    order = [from].concat(rest);
    orderPos = 0;
  }

  function load(autoplay) {
    const track = current();
    if (!track) { audio.removeAttribute('src'); audio.load(); emit(); return; }
    audio.src = '/api/stream/' + encodeURIComponent(track.id);
    audio.load();
    lastErrorCount = 0;
    if (autoplay) {
      const p = audio.play();
      if (p && p.catch) p.catch(() => { /* autoplay bloque */ });
    }
    updateMediaSession(track);
    emit();
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new window.MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: track.cover ? [
          { src: track.cover, sizes: '512x512', type: 'image/jpeg' },
        ] : [],
      });
      navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
    } catch (_) { /* ignore */ }
  }

  function step(delta) {
    if (!queue.length) return -1;
    if (shuffle) {
      const nextPos = orderPos + delta;
      if (nextPos >= 0 && nextPos < order.length) { orderPos = nextPos; return order[orderPos]; }
      if (repeat === 'all') {
        if (delta > 0) { buildOrder(index); return order[0]; }
        buildOrder(index); orderPos = order.length - 1; return order[orderPos];
      }
      return -1;
    }
    let n = index + delta;
    if (n < 0) {
      if (repeat === 'all') n = queue.length - 1; else return -1;
    }
    if (n >= queue.length) {
      if (repeat === 'all') n = 0; else return -1;
    }
    return n;
  }

  function next(auto) {
    if (repeat === 'one' && auto) { audio.currentTime = 0; audio.play(); return; }
    const n = step(1);
    if (n < 0) {
      audio.pause();
      audio.currentTime = 0;
      emit();
      return;
    }
    index = n;
    load(true);
    persist();
  }

  function prev() {
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    const n = step(-1);
    if (n < 0) { audio.currentTime = 0; emit(); return; }
    index = n;
    load(true);
    persist();
  }

  function persist() {
    store.set('queue', queue);
    store.set('index', index);
    store.set('shuffle', shuffle);
    store.set('repeat', repeat);
  }

  // ---- API publique ----
  const api = {
    setLibrary(tracks) {
      byId = new Map(tracks.map((t) => [t.id, t]));
      const savedQueue = store.get('queue', []);
      const savedIndex = store.get('index', -1);
      const valid = savedQueue.filter((id) => byId.has(id));
      if (valid.length) {
        queue = valid;
        index = savedIndex >= 0 && savedIndex < queue.length ? savedIndex : 0;
        if (shuffle) buildOrder(index);
      }
      emit();
    },
    on(fn) { listeners.push(fn); fn(snapshot()); },
    state: snapshot,
    current,
    getById(id) { return byId.get(id) || null; },

    playList(ids, startId) {
      if (!ids || !ids.length) return;
      queue = ids.slice();
      let start = 0;
      if (startId) {
        const i = queue.indexOf(startId);
        if (i >= 0) start = i;
      }
      index = start;
      if (shuffle) buildOrder(index);
      load(true);
      persist();
    },

    playNow(id) {
      const i = queue.indexOf(id);
      if (i < 0) return api.playList([id], id);
      index = i;
      if (shuffle) buildOrder(index);
      load(true);
      persist();
    },

    addNext(id) {
      if (!byId.has(id)) return;
      if (!queue.length) return api.playList([id], id);
      queue.splice(index + 1, 0, id);
      if (shuffle) buildOrder(index);
      emit();
      persist();
    },

    enqueue(ids) {
      const list = (ids || []).filter((id) => byId.has(id));
      if (!list.length) return 0;
      if (!queue.length) { api.playList(list, list[0]); return list.length; }
      queue = queue.concat(list);
      if (shuffle) buildOrder(index);
      emit();
      persist();
      return list.length;
    },

    removeFromQueue(i) {
      if (i < 0 || i >= queue.length) return;
      queue.splice(i, 1);
      if (i < index) index -= 1;
      else if (i === index) {
        index = Math.min(index, queue.length - 1);
        if (index >= 0) load(!audio.paused); else { audio.pause(); audio.removeAttribute('src'); }
      }
      if (shuffle) buildOrder(Math.max(index, 0));
      emit(); persist();
    },

    clearQueue() {
      queue = []; index = -1;
      audio.pause(); audio.removeAttribute('src'); audio.load();
      emit(); persist();
    },

    toggle() {
      if (!queue.length) return;
      if (!audio.src) { load(true); return; }
      if (audio.paused) audio.play().catch(() => {}); else audio.pause();
    },
    play() { if (!audio.src && queue.length) load(true); else audio.play().catch(() => {}); },
    pause() { audio.pause(); },
    next() { next(false); },
    prev() { prev(); },

    seekRatio(r) {
      if (!audio.duration) return;
      audio.currentTime = Math.max(0, Math.min(audio.duration - 0.1, audio.duration * r));
      emit();
    },
    seekTo(sec) { if (audio.duration) { audio.currentTime = Math.max(0, Math.min(audio.duration - 0.1, sec)); emit(); } },

    setVolume(v) {
      audio.volume = Math.max(0, Math.min(1, v));
      store.set('volume', audio.volume);
      emit();
    },

    toggleShuffle() {
      shuffle = !shuffle;
      if (shuffle) buildOrder(Math.max(index, 0)); else order = null;
      persist(); emit();
      return shuffle;
    },

    cycleRepeat() {
      repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
      persist(); emit();
      return repeat;
    },
    setRepeat(mode) { repeat = mode; persist(); emit(); },
    getRepeat: () => repeat,
    getShuffle: () => shuffle,
  };

  audio.volume = store.get('volume', 1);

  audio.addEventListener('play', emit);
  audio.addEventListener('pause', emit);
  audio.addEventListener('loadedmetadata', emit);
  audio.addEventListener('durationchange', emit);
  audio.addEventListener('ended', () => next(true));

  let tick = 0;
  audio.addEventListener('timeupdate', () => {
    tick++;
    if (tick % 4 !== 0) return; // ~4 fps suffit pour la barre
    emit();
  });

  audio.addEventListener('error', () => {
    const t = current();
    if (!t) return;
    lastErrorCount++;
    if (lastErrorCount === 1) toast('Lecture impossible : ' + t.title);
    if (lastErrorCount > 3) return;
    setTimeout(() => next(true), 400);
  });

  if ('mediaSession' in navigator) {
    const handlers = {
      play: () => api.play(),
      pause: () => api.pause(),
      previoustrack: () => api.prev(),
      nexttrack: () => api.next(),
      seekto: (d) => api.seekTo(d.seekTime),
    };
    for (const key of Object.keys(handlers)) {
      try { navigator.mediaSession.setActionHandler(key, handlers[key]); } catch (_) { /* non supporte */ }
    }
  }

  // position dans la barre de progression (verrouillage / bluetooth)
  setInterval(() => {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    if (!audio.duration || audio.paused) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        position: Math.min(audio.currentTime, audio.duration),
        playbackRate: audio.playbackRate,
      });
    } catch (_) { /* ignore */ }
  }, 5000);

  return api;
})();
