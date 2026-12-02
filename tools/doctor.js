'use strict';
// Diagnostic de l'installation Walkman, a lancer avant (ou apres) le serveur :
//   npm run doctor          affichage lisible
//   npm run doctor -- --json  sortie JSON (scripts, support)
// Code de sortie : 0 si aucun probleme bloquant, 1 si au moins une erreur.
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const tls = require('../lib/tls');
const { idFor } = require('../lib/library');
const { resolveMusicDir, musicDirCandidates } = require('../lib/config');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const COVERS_DIR = path.join(DATA_DIR, 'covers');
const CACHE_FILE = path.join(DATA_DIR, 'library-cache.json');
const TLS_CERT = process.env.TLS_CERT || path.join(DATA_DIR, 'tls', 'cert.pem');
const PORT = Number(process.env.PORT || 4321);
const CACHE_VERSION = 2;
const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.mp4', '.aac', '.ogg', '.oga', '.opus', '.wav', '.webm']);
const JSON_OUT = process.argv.includes('--json');
const POSITIONAL = process.argv.slice(2).filter((a) => !a.startsWith('-'));

const checks = [];
const add = (level, label, detail) => checks.push({ level, label, detail: detail || '' });

function countAudio(dir, depth) {
  let n = 0;
  if ((depth || 0) > 8) return n;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return n;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) n += countAudio(full, (depth || 0) + 1);
    else if (e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())) n++;
  }
  return n;
}

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', (err) => resolve({ free: false, code: err && err.code }));
    s.once('listening', () => s.close(() => resolve({ free: true })));
    s.listen(port, '0.0.0.0');
  });
}

async function main() {
  // 1) Node
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) add('ok', 'Node.js ' + process.version);
  else add('err', 'Node.js ' + process.version, 'Node 18 ou plus est requis');

  // 2) dossier musical
  const music = resolveMusicDir(ROOT, POSITIONAL[0]);
  let musicOk = false;
  try {
    musicOk = fs.statSync(music.dir).isDirectory();
  } catch (_) { /* absent */ }
  if (!musicOk) {
    add('err', 'Dossier musical introuvable : ' + music.dir,
      'passe un chemin en argument, ou definis MUSIC_DIR / config.json');
  } else {
    const count = countAudio(music.dir);
    add('ok', 'Dossier musical : ' + music.dir + '  (' + music.source + ')',
      count + ' fichier(s) audio');
    if (count === 0) {
      add('warn', 'Aucun fichier audio dans ce dossier',
        'formats acceptes : ' + Array.from(AUDIO_EXT).join(', '));
    }
  }

  // 3) cache de bibliotheque
  const cachedIds = new Set();
  let cacheEntries = 0;
  let cacheUsable = false;
  try {
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (raw && raw.v === CACHE_VERSION && raw.files) {
      cacheUsable = true;
      cacheEntries = Object.keys(raw.files).length;
      for (const rel of Object.keys(raw.files)) cachedIds.add(idFor(path.join(music.dir, rel)));
      add('ok', 'Cache valide : ' + cacheEntries + ' entree(s), version ' + raw.v);
    } else {
      add('warn', 'Cache dans un ancien format', 'il sera reconstruit au prochain scan');
    }
  } catch (_) {
    add('warn', 'Pas encore de cache', 'il sera cree au premier scan');
  }

  // 4) pochettes
  let coverFiles = [];
  try {
    coverFiles = fs.readdirSync(COVERS_DIR).filter((n) => /^[0-9a-f]{16}\.(jpg|png)$/.test(n));
  } catch (_) { /* dossier absent */ }
  if (cacheUsable) {
    const orphans = coverFiles.filter((n) => !cachedIds.has(n.slice(0, 16)));
    if (orphans.length) {
      add('warn', orphans.length + ' pochette(s) orpheline(s) dans data/covers',
        'elles seront supprimees au prochain scan');
    } else {
      add('ok', 'Pochettes : ' + coverFiles.length + ' fichier(s), aucune orpheline');
    }
  } else {
    add('ok', 'Pochettes : ' + coverFiles.length + ' fichier(s)');
  }

  // 5) port
  const port = await portFree(PORT);
  if (port.free) add('ok', 'Port ' + PORT + ' libre');
  else if (port.code === 'EADDRINUSE') add('warn', 'Port ' + PORT + ' deja utilise', 'un serveur tourne peut-etre deja (ou une autre application)');
  else add('err', 'Port ' + PORT + ' inaccessible (' + port.code + ')', 'choisis un port > 1024 avec PORT=...');

  // 6) certificat HTTPS
  const info = tls.certInfo(TLS_CERT);
  if (info.error) {
    add('warn', 'Pas de certificat HTTPS', 'normal en HTTP ; pour installer sur telephone : npm run cert');
  } else if (info.daysLeft < 0) {
    add('err', 'Certificat expire depuis ' + Math.abs(info.daysLeft) + ' jour(s)', 'relance npm run cert puis reinstalle-le sur le telephone');
  } else {
    add(info.daysLeft < 30 ? 'warn' : 'ok',
      'Certificat : ' + info.subject + ', ' + info.daysLeft + ' jour(s) restants',
      info.fingerprint);
    const san = info.san || '';
    const ips = tls.lanIPv4();
    const covered = ips.filter((ip) => san.indexOf('IP Address:' + ip) >= 0);
    if (ips.length && covered.length === 0) {
      add('warn', 'Le certificat ne couvre aucune adresse du reseau local',
        'adresses actuelles : ' + ips.join(', ') + ' — relance npm run cert');
    } else if (ips.length) {
      add('ok', 'Adresse couverte par le certificat : ' + covered.join(', '));
    }
  }

  // 7) ecriture dans data/
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const probe = path.join(DATA_DIR, '.doctor-' + process.pid);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    add('ok', 'Dossier data/ accessible en ecriture');
  } catch (err) {
    add('err', 'Dossier data/ non accessible en ecriture', String(err && err.message || err));
  }

  // 8) openssl (utile seulement pour generer le certificat)
  const ssl = tls.findOpenssl();
  if (ssl) add('ok', 'openssl : ' + ssl.version);
  else add('warn', 'openssl introuvable', 'necessaire uniquement pour npm run cert');

  report();
}

function report() {
  const count = { ok: 0, warn: 0, err: 0 };
  for (const c of checks) count[c.level]++;
  if (JSON_OUT) {
    console.log(JSON.stringify({
      app: 'walkman',
      node: process.version,
      platform: process.platform,
      port: PORT,
      musicCandidates: musicDirCandidates(ROOT, POSITIONAL[0]).map((c) => ({ source: c.source, dir: c.dir })),
      checks,
      summary: count,
    }, null, 2));
  } else {
    console.log('Walkman - diagnostic');
    console.log('');
    for (const c of checks) {
      const tag = c.level === 'ok' ? '[OK]  ' : c.level === 'warn' ? '[WARN]' : '[ERR] ';
      console.log('  ' + tag + ' ' + c.label);
      if (c.detail) console.log('         ' + c.detail);
    }
    console.log('');
    console.log('  Resume : ' + count.ok + ' OK, ' + count.warn + ' avertissement(s), ' + count.err + ' erreur(s)');
    if (count.err === 0) {
      console.log('  Pret : lance `npm start` (HTTP) ou `npm run start:https` (HTTPS + installation telephone).');
    } else {
      console.log('  Corrige les erreurs ci-dessus avant de demarrer.');
    }
  }
  process.exitCode = count.err > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error('Diagnostic impossible :', err && err.message || err);
  process.exit(1);
});
