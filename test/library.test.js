'use strict';
// Verifie le scan : parallelisme, equivalence des resultats, cache, pochettes.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { Library } = require('../lib/library');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 7)]);
const N = 60;

function syncsafe(n) {
  return Buffer.from([(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f]);
}

function frame(id, payload) {
  const head = Buffer.alloc(10);
  head.write(id, 0, 'latin1');
  head.writeUInt32BE(payload.length, 4);
  return Buffer.concat([head, payload]);
}

function textFrame(id, text) {
  return frame(id, Buffer.concat([Buffer.from([3]), Buffer.from(text, 'utf8')]));
}

const APIC = frame('APIC', Buffer.concat([
  Buffer.from([0]), Buffer.from('image/png\0', 'latin1'), Buffer.from([3]), Buffer.from('\0'), PNG,
]));

function mp3(title, artist, album, track, withCover) {
  const frames = Buffer.concat([
    textFrame('TIT2', title), textFrame('TPE1', artist),
    textFrame('TALB', album), textFrame('TRCK', String(track)),
  ].concat(withCover ? [APIC] : []));
  const header = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([3, 0, 0]), syncsafe(frames.length)]);
  const mpeg = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413, 0)]);
  return Buffer.concat([header, frames, mpeg, Buffer.alloc(413 * 60, 0)]);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'walkman-lib-'));
const music = path.join(root, 'music');
for (let i = 0; i < N; i++) {
  const dir = path.join(music, 'Album ' + (i % 5));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'piste-' + i + '.mp3'),
    mp3('Titre ' + i, 'Artiste ' + (i % 7), 'Album ' + (i % 5), i + 1, i % 3 === 0));
}
// fichier illisible : doit etre indexe par son nom sans interrompre le scan
fs.writeFileSync(path.join(music, 'casse.mp3'), Buffer.from([0xff, 0xfb, 0x00, 0x11, 0x22]));

async function scanWith(concurrency) {
  if (concurrency) process.env.WALKMAN_SCAN_CONCURRENCY = String(concurrency);
  else delete process.env.WALKMAN_SCAN_CONCURRENCY;
  const lib = new Library(music, fs.mkdtempSync(path.join(root, 'data-')));
  await lib.init();
  const tracks = await lib.scan();
  return { lib, tracks };
}

const sameTrack = (t) => JSON.stringify([t.id, t.title, t.artist, t.album, t.albumArtist, t.track, t.duration, !!t.cover]);

(async () => {
  const seq = await scanWith(1);
  const par = await scanWith(8);

  // 1) le nombre de fichiers traites en parallele ne change pas le resultat
  assert.deepStrictEqual(par.tracks.map(sameTrack), seq.tracks.map(sameTrack), 'resultats identiques');
  assert.strictEqual(par.tracks.length, N + 1, 'fichiers indexes');
  console.log('OK - scan parallele equivalent au scan sequentiel (' + par.tracks.length + ' pistes)');

  // 2) un fichier illisible ne fait pas echouer le scan
  const casse = par.tracks.find((t) => t.path === 'casse.mp3');
  assert.ok(casse && casse.title === 'casse' && casse.artist === 'Artiste inconnu', 'fichier casse');
  console.log('OK - fichier illisible indexe par son nom');

  // 3) tri artiste > album > piste > titre
  const nat = (a, b) => String(a || '').localeCompare(String(b || ''), 'fr', { numeric: true, sensitivity: 'base' });
  const cmp = (a, b) => nat(a.albumArtist, b.albumArtist) || nat(a.album, b.album) ||
    nat(a.track, b.track) || nat(a.title, b.title);
  for (let i = 1; i < par.tracks.length; i++) {
    assert.ok(cmp(par.tracks[i - 1], par.tracks[i]) <= 0, 'tri a l index ' + i);
  }
  console.log('OK - tri stable');

  // 4) cache versionne + extension de pochette memorisee
  const cacheFile = path.join(par.lib.dataDir, 'library-cache.json');
  const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  assert.strictEqual(cache.v, 2, 'version de cache');
  const key = Object.keys(cache.files).find((k) => k.indexOf('piste-0.mp3') >= 0);
  assert.strictEqual(cache.files[key].cover, 'png', 'extension memorisee');
  assert.strictEqual(par.lib.cache === cache.files, false, 'cache recharge');
  console.log('OK - cache v2 avec extension de pochette');

  // 5) rescan sans changement : rien ne bouge
  const before = par.tracks.map(sameTrack);
  const again = await par.lib.scan();
  assert.deepStrictEqual(again.map(sameTrack), before, 'rescan stable');
  console.log('OK - rescan sans changement identique');

  // 6) pochette supprimee a la main -> on ne sert plus d URL morte
  const covered = par.tracks.find((t) => t.cover);
  fs.rmSync(par.lib.coverPath(covered.id));
  const afterDel = await par.lib.scan();
  assert.strictEqual(afterDel.find((t) => t.id === covered.id).cover, null, 'pochette disparue');
  console.log('OK - pochette supprimee detectee');

  // 7) fichier retague -> relu
  fs.writeFileSync(path.join(music, 'Album 0', 'piste-0.mp3'), mp3('Titre modifie', 'Nouvel Artiste', 'Album 0', 1, false));
  const afterTag = await par.lib.scan();
  const mod = afterTag.find((t) => t.title === 'Titre modifie');
  assert.ok(mod && mod.artist === 'Nouvel Artiste', 'retag relu');
  console.log('OK - fichier retague relu');

  // 8) progression du scan (lue par GET /api/status)
  assert.strictEqual(par.lib.progress.scanning, false, 'pas de scan en cours');
  assert.strictEqual(par.lib.progress.done, par.lib.progress.total, 'avancement complet');
  assert.strictEqual(par.lib.progress.total, N + 1, 'total = nombre de fichiers');

  const pending = par.lib.scan();
  const seen = [];
  for (let i = 0; i < 200; i++) {
    const p = par.lib.progress;
    if (p.scanning) seen.push({ done: p.done, total: p.total });
    if (p.scanning && p.done > 0) break;
    await new Promise((r) => setTimeout(r, 2));
  }
  const during = par.lib.progress;
  assert.ok(during.scanning || seen.length > 0, 'un scan en cours a ete observe');
  assert.strictEqual(during.total, N + 1, 'total connu pendant le scan');
  assert.ok(during.done <= during.total, 'avancement dans les bornes');
  await pending;
  assert.strictEqual(par.lib.progress.done, N + 1, 'avancement final complet');
  assert.strictEqual(par.lib.progress.scanning, false, 'scan termine');
  assert.ok(par.lib.progress.finishedAt >= par.lib.progress.startedAt, 'horodatage coherent');
  console.log('OK - progression du scan exposee (done/total/scanning)');

  // 9) pochettes orphelines : une piste supprimee emporte sa pochette
  const coversDir = path.join(par.lib.dataDir, 'covers');
  const victim = afterTag.find((t) => t.cover);
  const victimCover = par.lib.coverPath(victim.id);
  assert.ok(victimCover, 'pochette de la victime presente');
  // une autre piste avec pochette doit conserver la sienne
  const survivor = afterTag.find((t) => t.cover && t.id !== victim.id && par.lib.coverPath(t.id));
  const survivorCover = par.lib.coverPath(survivor.id);
  assert.ok(survivorCover, 'pochette du temoin presente');

  fs.rmSync(path.join(music, victim.path.split('/').join(path.sep)));
  // fichiers etrangers au dossier : ne doivent jamais etre touches
  fs.writeFileSync(path.join(coversDir, 'notes.txt'), 'a garder');
  fs.writeFileSync(path.join(coversDir, 'zzz.jpg'), 'pas un id');

  const prunedList = await par.lib.scan();
  assert.ok(!prunedList.some((t) => t.id === victim.id), 'piste supprimee retiree de l index');
  assert.ok(!fs.existsSync(victimCover), 'pochette orpheline supprimee');
  assert.ok(fs.existsSync(survivorCover), 'pochette toujours utilisee conservee');
  assert.ok(fs.existsSync(path.join(coversDir, 'notes.txt')), 'fichier etranger conserve');
  assert.ok(fs.existsSync(path.join(coversDir, 'zzz.jpg')), 'fichier au nom non conforme conserve');
  assert.strictEqual(par.lib.lastPrune, 1, 'une seule pochette orpheline');
  console.log('OK - pochettes orphelines purgees (' + par.lib.lastPrune + '), fichiers etrangers intacts');

  fs.rmSync(root, { recursive: true, force: true });
  console.log('OK - scan de bibliotheque valide');
})().catch((e) => {
  console.error('ECHEC :', e.message);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {}
  process.exit(1);
});
