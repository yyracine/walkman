'use strict';
// Walkman - serveur local de musique (aucune dependance externe)
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Library } = require('./lib/library');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 4321);

// --- options de ligne de commande ---
const ARGV = process.argv.slice(2);
const FLAGS = ARGV.filter((a) => a.startsWith('-'));
const POSITIONAL = ARGV.filter((a) => !a.startsWith('-'));
const USE_HTTPS = FLAGS.includes('--https') || /^(1|true|oui|yes)$/i.test(process.env.HTTPS || '');
const TLS_KEY = process.env.TLS_KEY || path.join(DATA_DIR, 'tls', 'key.pem');
const TLS_CERT = process.env.TLS_CERT || path.join(DATA_DIR, 'tls', 'cert.pem');

let VERSION = '';
try {
  VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '';
} catch (_) { /* pas de package.json : sans importance */ }

if (FLAGS.includes('--help') || FLAGS.includes('-h')) {
  console.log('Walkman - lecteur de musique local');
  console.log('');
  console.log('  node server.js [dossier-musique] [--https] [--cert-info]');
  console.log('');
  console.log('  --https       sert en HTTPS avec data/tls/cert.pem (node tools/make-cert.js)');
  console.log('  --cert-info   affiche le certificat (sujet, validite, empreinte) et quitte');
  console.log('  dossier       dossier musical (sinon MUSIC_DIR, config.json, ~/Music, ./music)');
  console.log('');
  console.log('  PORT=4400 node server.js      change le port (defaut 4321)');
  process.exit(0);
}

// --- certificat TLS ---
function readCertInfo() {
  let pem;
  try {
    pem = fs.readFileSync(TLS_CERT, 'utf8');
  } catch (err) {
    return { error: 'certificat introuvable (' + TLS_CERT + ') : lance npm run cert' };
  }
  if (typeof crypto.X509Certificate !== 'function') {
    return { error: 'Node ' + process.version + ' ne sait pas lire les certificats X.509' };
  }
  try {
    const x = new crypto.X509Certificate(pem);
    const validTo = new Date(x.validTo);
    const validFrom = new Date(x.validFrom);
    return {
      subject: String(x.subject || '').replace(/\n/g, ', ').trim(),
      san: String(x.subjectAltName || ''),
      validFrom,
      validTo,
      fingerprint: String(x.fingerprint256 || ''),
      daysLeft: Math.floor((validTo.getTime() - Date.now()) / 86400000),
    };
  } catch (err) {
    return { error: 'certificat illisible : ' + (err && err.message || err) };
  }
}

function printCertInfo(info) {
  console.log('  Sujet          : ' + info.subject);
  console.log('  Valide du      : ' + info.validFrom.toISOString().slice(0, 10) +
    '  au  ' + info.validTo.toISOString().slice(0, 10) +
    (info.daysLeft >= 0 ? '  (' + info.daysLeft + ' jours restants)' : '  (EXPIRE)'));
  console.log('  Empreinte      : ' + info.fingerprint);
  if (info.san) console.log('  Noms couverts  : ' + info.san.replace(/DNS:/g, '').replace(/IP Address:/g, ''));
}

// Etat du certificat, memoise (le fichier ne change qu'apres npm run cert)
let certCache = { mtime: -1, info: null };
function certState() {
  let mtime;
  try {
    mtime = fs.statSync(TLS_CERT).mtimeMs;
  } catch (_) {
    return { ok: false, error: 'aucun certificat' };
  }
  if (certCache.mtime !== mtime) {
    const info = readCertInfo();
    certCache = { mtime, info };
  }
  const info = certCache.info;
  if (!info || info.error) return { ok: false, error: (info && info.error) || 'certificat illisible' };
  return {
    ok: true,
    subject: info.subject,
    daysLeft: info.daysLeft,
    fingerprint: info.fingerprint,
  };
}

if (FLAGS.includes('--cert-info')) {
  console.log('Walkman - certificat HTTPS');
  console.log('');
  const info = readCertInfo();
  if (info.error) {
    console.error('  ' + info.error);
    process.exit(1);
  }
  printCertInfo(info);
  const urls = lanUrls(PORT, 'https');
  for (const u of urls) console.log('  A approuver    : ' + u + '/cert.pem');
  console.log('');
  console.log('  Certificat auto-signe : le telephone doit accepter l\'avertissement, et');
  console.log('  l\'installer comme autorite pour debloquer l\'installation native.');
  process.exit(0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const AUDIO_MIME = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  webm: 'audio/webm',
};

function resolveMusicDir() {
  const candidates = [
    POSITIONAL[0],
    process.env.MUSIC_DIR,
    (() => {
      try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')).musicDir; } catch (_) { return null; }
    })(),
    path.join(os.homedir(), 'Music'),
    path.join(ROOT, 'music'),
  ];
  for (const c of candidates) {
    if (!c) continue;
    try {
      if (fs.statSync(c).isDirectory()) return path.resolve(c);
    } catch (_) { /* next */ }
  }
  return path.join(os.homedir(), 'Music');
}

const musicDir = resolveMusicDir();
const library = new Library(musicDir, DATA_DIR);
const playlistsFile = path.join(DATA_DIR, 'playlists.json');

function readPlaylists() {
  try {
    const list = JSON.parse(fs.readFileSync(playlistsFile, 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch (_) {
    return [];
  }
}

function writePlaylists(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(playlistsFile, JSON.stringify(list, null, 2));
}

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^([/\\])+/, ''));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      // app shell fallback
      if (!path.extname(file)) {
        return sendFile(req, res, path.join(PUBLIC_DIR, 'index.html'));
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Introuvable');
      return;
    }
    sendFile(req, res, file, stat);
  });
}

function sendFile(req, res, file, stat) {
  fs.stat(file, (err, st) => {
    if (err) { res.writeHead(404).end('Introuvable'); return; }
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const headers = {
      'Content-Type': type,
      'Last-Modified': st.mtime.toUTCString(),
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      'Accept-Ranges': 'bytes',
    };
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        let start = m[1] === '' ? st.size - Number(m[2]) : Number(m[1]);
        let end = m[1] === '' || m[2] === '' ? st.size - 1 : Number(m[2]);
        start = Math.max(0, start);
        end = Math.min(end, st.size - 1);
        if (start > end) {
          res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }).end();
          return;
        }
        headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size;
        headers['Content-Length'] = end - start + 1;
        res.writeHead(206, headers);
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file, { start, end }).pipe(res);
        return;
      }
    }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

function streamAudio(req, res, track) {
  const file = library.absPath(track);
  fs.stat(file, (err, st) => {
    if (err) { res.writeHead(404).end('Fichier introuvable'); return; }
    const type = AUDIO_MIME[track.ext] || 'application/octet-stream';
    const headers = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=86400',
      'Last-Modified': st.mtime.toUTCString(),
    };
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        let start = m[1] === '' ? st.size - Number(m[2]) : Number(m[1]);
        let end = m[1] === '' || m[2] === '' ? st.size - 1 : Number(m[2]);
        start = Math.max(0, start);
        end = Math.min(end, st.size - 1);
        if (start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }).end(); return; }
        headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size;
        headers['Content-Length'] = end - start + 1;
        res.writeHead(206, headers);
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file, { start, end }).pipe(res);
        return;
      }
    }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method;

  if (parts[1] === 'tracks' && parts.length === 2) {
    return json(res, 200, { musicDir, count: library.tracks.length, tracks: library.tracks });
  }

  if (parts[1] === 'status' && parts.length === 2) {
    const p = library.progress;
    return json(res, 200, {
      scanning: p.scanning,
      done: p.done,
      total: p.total,
      count: library.tracks.length,
      elapsedMs: p.startedAt ? (p.finishedAt || Date.now()) - p.startedAt : 0,
      cert: certState(),
    });
  }

  if (parts[1] === 'diagnostic' && parts.length === 2) {
    const p = library.progress;
    return json(res, 200, {
      app: 'walkman',
      version: VERSION,
      node: process.version,
      platform: process.platform,
      https: USE_HTTPS,
      port: PORT,
      cert: certState(),
      certUrl: '/cert.pem',
      musicDir,
      tracks: library.tracks.length,
      scan: { scanning: p.scanning, done: p.done, total: p.total },
    });
  }

  if (parts[1] === 'scan' && method === 'POST') {
    const tracks = await library.scan();
    return json(res, 200, { count: tracks.length, pruned: library.lastPrune });
  }

  if (parts[1] === 'stream' && parts[2]) {
    const track = library.byId.get(parts[2]);
    if (!track) return json(res, 404, { error: 'piste inconnue' });
    return streamAudio(req, res, track);
  }

  if (parts[1] === 'cover' && parts[2]) {
    const p = library.coverPath(parts[2]);
    if (!p) return json(res, 404, { error: 'pas de pochette' });
    return sendFile(req, res, p);
  }

  if (parts[1] === 'playlists') {
    if (method === 'GET') return json(res, 200, { playlists: readPlaylists() });
    if (method === 'POST') {
      const raw = await readBody(req);
      let payload;
      try { payload = JSON.parse(raw.toString('utf8')); } catch (_) { return json(res, 400, { error: 'json invalide' }); }
      const list = readPlaylists();
      const now = Date.now();
      if (payload.id) {
        const found = list.find((p) => p.id === payload.id);
        if (!found) return json(res, 404, { error: 'playlist inconnue' });
        if (typeof payload.name === 'string' && payload.name.trim()) found.name = payload.name.trim().slice(0, 80);
        if (Array.isArray(payload.tracks)) found.tracks = payload.tracks.slice(0, 5000).map(String);
        found.updatedAt = now;
        writePlaylists(list);
        return json(res, 200, { playlist: found });
      }
      const pl = {
        id: crypto.randomBytes(6).toString('hex'),
        name: (payload.name || 'Ma playlist').trim().slice(0, 80),
        tracks: Array.isArray(payload.tracks) ? payload.tracks.slice(0, 5000).map(String) : [],
        createdAt: now,
        updatedAt: now,
      };
      list.push(pl);
      writePlaylists(list);
      return json(res, 200, { playlist: pl });
    }
    if (method === 'DELETE' && parts[2]) {
      const list = readPlaylists().filter((p) => p.id !== parts[2]);
      writePlaylists(list);
      return json(res, 200, { ok: true });
    }
  }

  return json(res, 404, { error: 'route inconnue' });
}

function handleRequest(req, res) {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (_) {
    res.writeHead(400).end('Requete invalide');
    return;
  }
  // le certificat public, telechargeable pour etre approuve sur le telephone
  if (url.pathname === '/cert.pem') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end('Methode non autorisee');
      return;
    }
    let pem;
    try {
      pem = fs.readFileSync(TLS_CERT);
    } catch (_) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Pas de certificat : node tools/make-cert.js');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="walkman-cert.pem"',
      'Content-Length': pem.length,
    });
    res.end(req.method === 'HEAD' ? undefined : pem);
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      console.error('[api]', err);
      if (!res.headersSent) json(res, 500, { error: String(err && err.message || err) });
      else res.end();
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end('Methode non autorisee');
    return;
  }
  serveStatic(req, res, url.pathname);
}

function createServer() {
  if (!USE_HTTPS) return http.createServer(handleRequest);
  const https = require('https');
  let key;
  let cert;
  try {
    key = fs.readFileSync(TLS_KEY);
    cert = fs.readFileSync(TLS_CERT);
  } catch (err) {
    console.error('  HTTPS demande, mais le certificat est illisible :');
    console.error('    cle  : ' + TLS_KEY);
    console.error('    cert : ' + TLS_CERT);
    console.error('  Genere-le avec :  node tools/make-cert.js');
    console.error('  (' + (err && err.message || err) + ')');
    process.exit(1);
  }
  return https.createServer({ key, cert }, handleRequest);
}

const server = createServer();

function lanUrls(port, scheme) {
  const proto = scheme || (USE_HTTPS ? 'https' : 'http');
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(proto + '://' + net.address + ':' + port);
    }
  }
  return out;
}

// Arret propre : on ferme l'ecoute, on laisse les ecritures en cours se terminer.
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log('');
  console.log('  ' + signal + ' recu : arret du serveur...');
  // les flux audio en cours gardent la socket ouverte : on ne les attend pas
  if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  const done = () => {
    console.log('  serveur arrete.');
    process.exit(0);
  };
  server.close(done);
  // filet de securite si une socket refuse de se fermer
  setTimeout(done, 2000).unref();
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  try { process.on(sig, () => shutdown(sig)); } catch (_) { /* signal absent de la plateforme */ }
}

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error('  Le port ' + PORT + ' est deja utilise.');
    console.error('  Arrete l\'autre instance, ou lance avec un autre port :');
    console.error('    ' + (process.platform === 'win32' ? 'set PORT=4400 && node server.js' : 'PORT=4400 node server.js'));
  } else if (err && err.code === 'EACCES') {
    console.error('  Acces refuse au port ' + PORT + ' (port privilegie ?). Choisis un port > 1024.');
  } else {
    console.error('  Erreur du serveur :', err && err.message || err);
  }
  process.exit(1);
});

(async () => {
  await library.init();
  console.log('Walkman');
  console.log('  dossier musique : ' + musicDir);
  console.log('  analyse de la bibliotheque...');
  const t0 = Date.now();
  try {
    const tracks = await library.scan();
    console.log('  ' + tracks.length + ' piste(s) indexee(s) en ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
    if (library.lastPrune > 0) {
      console.log('  ' + library.lastPrune + ' pochette(s) orpheline(s) supprimee(s)');
    }
  } catch (err) {
    console.error('  analyse impossible :', err.message);
  }
  server.listen(PORT, '0.0.0.0', () => {
    const scheme = USE_HTTPS ? 'https' : 'http';
    console.log('');
    console.log('  Mode           : ' + (USE_HTTPS ? 'HTTPS (certificat auto-signe)' : 'HTTP'));
    if (USE_HTTPS) {
      const info = readCertInfo();
      if (info.error) {
        console.log('  Certificat     : ' + info.error);
      } else {
        printCertInfo(info);
        if (info.daysLeft < 30) {
          console.log('  Attention      : certificat bientot expire, relance npm run cert');
        }
      }
    }
    console.log('  Sur ce PC      : ' + scheme + '://localhost:' + PORT);
    for (const u of lanUrls(PORT)) console.log('  Sur le telephone : ' + u);
    if (USE_HTTPS) {
      const certUrl = lanUrls(PORT)[0];
      if (certUrl) console.log('  A approuver    : ' + certUrl + '/cert.pem');
    }
    console.log('');
    console.log('  Ctrl+C pour arreter.');
  });
})();
