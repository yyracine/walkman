'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readTags } = require('./tags');

const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.mp4', '.aac', '.ogg', '.oga', '.opus', '.wav', '.webm']);

// Incrementer a chaque changement de lecture des metadonnees : invalide le cache.
const CACHE_VERSION = 2;

function idFor(absPath) {
  return crypto.createHash('sha1').update(absPath.toLowerCase()).digest('hex').slice(0, 16);
}

function naturalCompare(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'fr', { numeric: true, sensitivity: 'base' });
}

class Library {
  constructor(musicDir, dataDir) {
    this.musicDir = path.resolve(musicDir);
    this.dataDir = path.resolve(dataDir);
    this.coversDir = path.join(this.dataDir, 'covers');
    this.cacheFile = path.join(this.dataDir, 'library-cache.json');
    this.tracks = [];
    this.byId = new Map();
    this.scanning = false;
    this.cache = {};
    this.lastPrune = 0;
    // avancement du scan, lu par GET /api/status
    this.progress = { scanning: false, done: 0, total: 0, startedAt: 0, finishedAt: 0 };
  }

  async init() {
    await fs.promises.mkdir(this.coversDir, { recursive: true });
    try {
      const parsed = JSON.parse(await fs.promises.readFile(this.cacheFile, 'utf8'));
      // ancien format (objet plat, sans version) -> ignore, on reanalyse
      this.cache = parsed && parsed.v === CACHE_VERSION && parsed.files ? parsed.files : {};
    } catch (_) {
      this.cache = {};
    }
  }

  async walk(dir, out, depth = 0) {
    if (depth > 8) return;
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await this.walk(full, out, depth + 1);
      } else if (e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())) {
        out.push(full);
      }
    }
  }

  // Analyse d'un fichier : metadonnees (cache ou tags) + pochette.
  // Renvoie { rel, track, entry } ou null si le fichier est illisible.
  async inspect(abs) {
    let stat;
    try {
      stat = await fs.promises.stat(abs);
    } catch (_) {
      return null;
    }
    const rel = path.relative(this.musicDir, abs);
    const id = idFor(abs);
    const cached = this.cache[rel];
    const hit = !!(cached && cached.size === stat.size && cached.mtime === stat.mtimeMs);
    let meta;
    let coverExt;

    if (hit) {
      meta = cached.meta;
      // une seule verification d'acces, et seulement si une pochette est attendue
      if (cached.cover === undefined) coverExt = await this.hasCover(id);
      else if (cached.cover) coverExt = (await this.coverExists(id, cached.cover)) ? cached.cover : null;
      else coverExt = null;
    } else {
      const raw = await readTags(abs);
      meta = {
        title: raw.title || '',
        artist: raw.artist || '',
        album: raw.album || '',
        albumArtist: raw.albumArtist || raw.artist || '',
        year: raw.year || '',
        track: raw.track || '',
        genre: raw.genre || '',
        duration: Math.round(raw.duration || 0),
      };
      coverExt = raw.cover ? await this.saveCover(id, raw.cover) : await this.hasCover(id);
    }

    // pas de tags -> on retombe sur le nom du fichier
    if (!meta.title) {
      const base = path.basename(rel, path.extname(rel));
      const m = base.match(/^(\d{1,3})[\s._-]+(.*)$/);
      if (m) {
        if (!meta.track) meta.track = m[1];
        meta.title = m[2];
      } else {
        meta.title = base;
      }
      const dash = meta.title.split(/\s+-\s+/);
      if (!meta.artist && dash.length > 1) {
        meta.artist = dash[0].trim();
        meta.title = dash.slice(1).join(' - ').trim();
      }
    }
    if (!meta.artist) meta.artist = 'Artiste inconnu';
    if (!meta.album) meta.album = 'Album inconnu';
    if (!meta.albumArtist) meta.albumArtist = meta.artist;

    return {
      rel,
      entry: { size: stat.size, mtime: stat.mtimeMs, meta, cover: coverExt || null },
      track: {
        id,
        path: rel.split(path.sep).join('/'),
        title: meta.title,
        artist: meta.artist,
        album: meta.album,
        albumArtist: meta.albumArtist,
        year: String(meta.year || ''),
        track: String(meta.track || ''),
        genre: String(meta.genre || ''),
        duration: meta.duration || 0,
        size: stat.size,
        mtime: Math.round(stat.mtimeMs),
        ext: path.extname(abs).slice(1).toLowerCase(),
        cover: coverExt ? '/api/cover/' + id : null,
      },
    };
  }

  async scan() {
    if (this.scanning) return this.tracks;
    this.scanning = true;
    try {
      const files = [];
      await this.walk(this.musicDir, files);
      this.progress = { scanning: true, done: 0, total: files.length, startedAt: Date.now(), finishedAt: 0 };

      // analyse en parallele : les fichiers sont lus independamment, l'ordre
      // d'origine est conserve via l'index pour un resultat deterministe
      const concurrency = Math.max(1, Math.min(32, Number(process.env.WALKMAN_SCAN_CONCURRENCY) || 8));
      const results = new Array(files.length);
      let cursor = 0;
      const worker = async () => {
        while (cursor < files.length) {
          const i = cursor++;
          try {
            results[i] = await this.inspect(files[i]);
          } catch (_) {
            results[i] = null; // fichier casse : on ignore
          }
          this.progress.done = this.progress.done + 1;
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));

      const fetched = [];
      const nextCache = {};
      for (const r of results) {
        if (!r) continue;
        fetched.push(r.track);
        nextCache[r.rel] = r.entry;
      }
      fetched.sort((a, b) => naturalCompare(a.albumArtist, b.albumArtist) || naturalCompare(a.album, b.album) ||
        naturalCompare(a.track, b.track) || naturalCompare(a.title, b.title));
      this.tracks = fetched;
      this.byId = new Map(fetched.map((t) => [t.id, t]));
      this.cache = nextCache;
      // ecriture atomique : un arret brutal ne laisse pas de cache tronque
      const tmp = this.cacheFile + '.tmp';
      await fs.promises.writeFile(tmp, JSON.stringify({ v: CACHE_VERSION, files: nextCache }));
      await fs.promises.rename(tmp, this.cacheFile);
      this.lastPrune = await this.pruneCovers(new Set(fetched.map((t) => t.id)));
      return this.tracks;
    } finally {
      this.scanning = false;
      this.progress.scanning = false;
      this.progress.finishedAt = Date.now();
    }
  }

  absPath(track) {
    return path.join(this.musicDir, track.path.split('/').join(path.sep));
  }

  async hasCover(id) {
    for (const ext of ['jpg', 'png']) {
      if (await this.coverExists(id, ext)) return ext;
    }
    return null;
  }

  async coverExists(id, ext) {
    try {
      await fs.promises.access(path.join(this.coversDir, id + '.' + ext));
      return true;
    } catch (_) {
      return false;
    }
  }

  async saveCover(id, cover) {
    const ext = cover.mime.indexOf('png') >= 0 ? 'png' : 'jpg';
    try {
      await fs.promises.writeFile(path.join(this.coversDir, id + '.' + ext), cover.data);
      return ext;
    } catch (_) {
      return null;
    }
  }

  coverPath(id) {
    for (const ext of ['jpg', 'png']) {
      const p = path.join(this.coversDir, id + '.' + ext);
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  // Supprime les pochettes dont la piste n'existe plus.
  // Seuls les fichiers nommes <id hex 16>.<jpg|png> sont concernes : tout le
  // reste (fichiers etrangers au dossier) est laisse intact.
  async pruneCovers(activeIds) {
    let names;
    try {
      names = await fs.promises.readdir(this.coversDir);
    } catch (_) {
      return 0;
    }
    let removed = 0;
    for (const name of names) {
      const m = /^([0-9a-f]{16})\.(jpg|png)$/.exec(name);
      if (!m || activeIds.has(m[1])) continue;
      try {
        await fs.promises.unlink(path.join(this.coversDir, name));
        removed++;
      } catch (_) { /* ignore */ }
    }
    return removed;
  }
}

module.exports = { Library, idFor };
