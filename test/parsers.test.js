'use strict';
// Verification des parseurs de metadonnees sur des fichiers synthetiques.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { readTags } = require('../lib/tags');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'walkman-test-'));
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 7)]);

function syncsafe(n) {
  return Buffer.from([(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f]);
}

function id3Frame(id, payload) {
  const head = Buffer.alloc(10);
  head.write(id, 0, 'latin1');
  head.writeUInt32BE(payload.length, 4);
  return Buffer.concat([head, payload]);
}

function textFrame(id, text) {
  return id3Frame(id, Buffer.concat([Buffer.from([3]), Buffer.from(text, 'utf8')]));
}

function apicFrame(mime, img) {
  const parts = [Buffer.from([0]), Buffer.from(mime + '\0', 'latin1'), Buffer.from([3]), Buffer.from('\0', 'latin1'), img];
  return id3Frame('APIC', Buffer.concat(parts));
}

function buildMp3() {
  const frames = Buffer.concat([
    textFrame('TIT2', 'Titre Test'),
    textFrame('TPE1', 'Artiste Test'),
    textFrame('TALB', 'Album Test'),
    textFrame('TDRC', '2024'),
    textFrame('TRCK', '3/12'),
    apicFrame('image/png', PNG),
  ]);
  const header = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([3, 0, 0]), syncsafe(frames.length)]);
  // une trame MPEG1 layer3 128 kbit/s + padding
  const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413, 0)]);
  const p = path.join(tmp, 'test.mp3');
  fs.writeFileSync(p, Buffer.concat([header, frames, frame, Buffer.alloc(413 * 100, 0)]));
  return p;
}

function buildFlac() {
  const streaminfo = Buffer.alloc(34);
  const sr = 44100;
  const total = 44100 * 95;
  streaminfo[10] = (sr >> 12) & 0xff;
  streaminfo[11] = (sr >> 4) & 0xff;
  streaminfo[12] = ((sr & 0x0f) << 4) | (1 << 3) | ((15 >> 4) & 1);
  streaminfo[13] = ((15 & 0x0f) << 4) | ((total / 4294967296) & 0x0f);
  streaminfo.writeUInt32BE(total % 4294967296, 14);
  const siBlock = Buffer.concat([Buffer.from([0x00, 0, 0, 34]), streaminfo]);

  const comments = ['TITLE=Flac Titre', 'ARTIST=Flac Artiste', 'ALBUM=Flac Album', 'DATE=1999'];
  const parts = [];
  const vendor = Buffer.from('walkman-test', 'utf8');
  const vlen = Buffer.alloc(4); vlen.writeUInt32LE(vendor.length);
  parts.push(vlen, vendor);
  const cnt = Buffer.alloc(4); cnt.writeUInt32LE(comments.length);
  parts.push(cnt);
  for (const c of comments) {
    const b = Buffer.from(c, 'utf8');
    const l = Buffer.alloc(4); l.writeUInt32LE(b.length);
    parts.push(l, b);
  }
  const vc = Buffer.concat(parts);
  const vcHead = Buffer.from([0x04, (vc.length >> 16) & 0xff, (vc.length >> 8) & 0xff, vc.length & 0xff]);

  const picParts = [];
  const mime = Buffer.from('image/png', 'latin1');
  const p1 = Buffer.alloc(4); p1.writeUInt32BE(3);
  const p2 = Buffer.alloc(4); p2.writeUInt32BE(mime.length);
  const p3 = Buffer.alloc(4); p3.writeUInt32BE(0);
  const p4 = Buffer.alloc(4); p4.writeUInt32BE(PNG.length);
  picParts.push(p1, p2, mime, p3, p4, PNG);
  const pic = Buffer.concat(picParts);
  const picHead = Buffer.from([0x86, (pic.length >> 16) & 0xff, (pic.length >> 8) & 0xff, pic.length & 0xff]);

  const p = path.join(tmp, 'test.flac');
  fs.writeFileSync(p, Buffer.concat([Buffer.from('fLaC', 'latin1'), siBlock, vcHead, vc, picHead, pic, Buffer.alloc(4000, 0)]));
  return p;
}

(async () => {
  const mp3 = await readTags(buildMp3());
  assert.strictEqual(mp3.title, 'Titre Test', 'mp3 titre');
  assert.strictEqual(mp3.artist, 'Artiste Test', 'mp3 artiste');
  assert.strictEqual(mp3.album, 'Album Test', 'mp3 album');
  assert.strictEqual(mp3.year, '2024', 'mp3 annee');
  assert.strictEqual(mp3.track, '3/12', 'mp3 piste');
  assert.ok(mp3.cover && mp3.cover.mime === 'image/png', 'mp3 pochette');
  assert.ok(mp3.duration > 0, 'mp3 duree');

  const flac = await readTags(buildFlac());
  assert.strictEqual(flac.title, 'Flac Titre', 'flac titre');
  assert.strictEqual(flac.artist, 'Flac Artiste', 'flac artiste');
  assert.strictEqual(flac.album, 'Flac Album', 'flac album');
  assert.strictEqual(Math.round(flac.duration), 95, 'flac duree');
  assert.ok(flac.cover && flac.cover.mime === 'image/png', 'flac pochette');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('OK - parseurs ID3v2 et FLAC valides');
})().catch((e) => {
  console.error('ECHEC :', e.message);
  process.exit(1);
});
