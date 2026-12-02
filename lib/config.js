'use strict';
// Resolution du dossier musical, partagee par le serveur et le diagnostic.
const fs = require('fs');
const os = require('os');
const path = require('path');

// Ordre : argument explicite, MUSIC_DIR, config.json, ~/Music, <projet>/music
function musicDirCandidates(root, explicit, env) {
  const e = env || process.env;
  const fromConfig = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')).musicDir || null;
    } catch (_) {
      return null;
    }
  })();
  return [
    { source: 'argument', dir: explicit || null },
    { source: 'MUSIC_DIR', dir: e.MUSIC_DIR || null },
    { source: 'config.json', dir: fromConfig },
    { source: '~/Music', dir: path.join(os.homedir(), 'Music') },
    { source: './music', dir: path.join(root, 'music') },
  ];
}

function resolveMusicDir(root, explicit, env) {
  for (const c of musicDirCandidates(root, explicit, env)) {
    if (!c.dir) continue;
    try {
      if (fs.statSync(c.dir).isDirectory()) {
        return { dir: path.resolve(c.dir), source: c.source };
      }
    } catch (_) { /* suivant */ }
  }
  const fallback = path.join(os.homedir(), 'Music');
  return { dir: fallback, source: 'defaut (dossier introuvable)' };
}

module.exports = { musicDirCandidates, resolveMusicDir };
