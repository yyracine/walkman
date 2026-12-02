'use strict';
// Minimal, dependency-free audio metadata reader (ID3v1/v2, FLAC, M4A/MP4, OGG, WAV).

const fs = require('fs');

function clean(s) {
  if (!s) return '';
  const i = s.indexOf('\u0000');
  if (i >= 0) s = s.slice(0, i);
  return s.replace(/\s+/g, ' ').trim();
}

function decodeText(enc, buf) {
  if (!buf || !buf.length) return '';
  if (enc === 1 || enc === 2) {
    let b = Buffer.from(buf);
    let be = enc === 2;
    if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) b = b.subarray(2);
    else if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) { b = b.subarray(2); be = true; }
    if (b.length % 2) b = b.subarray(0, b.length - 1);
    b = Buffer.from(b);
    if (be && b.length % 2 === 0) b.swap16();
    return clean(b.toString('utf16le'));
  }
  if (enc === 3) return clean(buf.toString('utf8'));
  return clean(buf.toString('latin1'));
}

function syncsafe(b, o) {
  return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
}

const ID3_TEXT = {
  TIT2: 'title', TT2: 'title',
  TPE1: 'artist', TP1: 'artist',
  TALB: 'album', TAL: 'album',
  TPE2: 'albumArtist', TP2: 'albumArtist',
  TDRC: 'year', TYER: 'year', TYE: 'year',
  TRCK: 'track', TRK: 'track',
  TCON: 'genre', TCO: 'genre',
  TCOM: 'composer', TCM: 'composer',
};

function splitTerm(buf, from, wide) {
  // returns index just after the terminating null(s)
  if (wide) {
    for (let i = from; i + 1 < buf.length; i += 2) {
      if (buf[i] === 0 && buf[i + 1] === 0) return i + 2;
    }
    return buf.length;
  }
  const i = buf.indexOf(0, from);
  return i < 0 ? buf.length : i + 1;
}

function handleId3Frame(id, data, out) {
  const key = ID3_TEXT[id];
  if (key) {
    const v = decodeText(data[0], data.subarray(1));
    if (v && !out[key]) out[key] = v;
    return;
  }
  if ((id === 'APIC' || id === 'PIC') && !out.cover && data.length > 8) {
    const enc = data[0];
    let i = 1;
    let mime;
    if (id === 'PIC') {
      mime = 'image/' + data.toString('latin1', 1, 4).toLowerCase().replace('jpg', 'jpeg');
      i = 4;
    } else {
      const j = data.indexOf(0, 1);
      if (j < 0) return;
      mime = data.toString('latin1', 1, j) || 'image/jpeg';
      i = j + 1;
    }
    i += 1; // picture type
    i = splitTerm(data, i, enc === 1 || enc === 2);
    const img = data.subarray(i);
    if (img.length > 64) out.cover = { mime: mime.indexOf('png') >= 0 ? 'image/png' : 'image/jpeg', data: img };
  }
}

function parseId3(buf) {
  if (buf.length < 10 || buf.toString('latin1', 0, 3) !== 'ID3') return null;
  const ver = buf[3];
  const flags = buf[5];
  const size = syncsafe(buf, 6);
  const end = Math.min(10 + size, buf.length);
  let off = 10;
  if (flags & 0x40) {
    if (ver === 4) off += syncsafe(buf, off);
    else off += 4 + buf.readUInt32BE(off);
  }
  const out = { cover: null };
  const idLen = ver === 2 ? 3 : 4;
  const headLen = ver === 2 ? 6 : 10;
  while (off + headLen <= end) {
    const id = buf.toString('latin1', off, off + idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let fsize;
    if (ver === 2) fsize = (buf[off + 3] << 16) | (buf[off + 4] << 8) | buf[off + 5];
    else if (ver === 4) fsize = syncsafe(buf, off + 4);
    else fsize = buf.readUInt32BE(off + 4);
    if (fsize <= 0 || off + headLen + fsize > end + 8) break;
    const data = buf.subarray(off + headLen, off + headLen + fsize);
    if (ver !== 2 && (buf.readUInt16BE(off + 8) & 0x000c)) { off += headLen + fsize; continue; }
    try { handleId3Frame(id, data, out); } catch (_) { /* ignore broken frame */ }
    off += headLen + fsize;
  }
  return out;
}

function parseId3v1(tail) {
  if (tail.length < 128 || tail.toString('latin1', tail.length - 128, tail.length - 125) !== 'TAG') return null;
  const o = tail.length - 125;
  return {
    title: clean(tail.toString('latin1', o, o + 30)),
    artist: clean(tail.toString('latin1', o + 30, o + 60)),
    album: clean(tail.toString('latin1', o + 60, o + 90)),
    year: clean(tail.toString('latin1', o + 90, o + 94)),
    track: String(tail[o + 94 + 28] || ''),
  };
}

function readVorbisComment(buf, start, end) {
  const out = {};
  let off = start;
  if (off + 4 > end) return out;
  const vlen = buf.readUInt32LE(off);
  off += 4 + vlen;
  if (off + 4 > end) return out;
  const count = buf.readUInt32LE(off);
  off += 4;
  for (let i = 0; i < count && off + 4 <= end; i++) {
    const len = buf.readUInt32LE(off);
    off += 4;
    if (off + len > end) break;
    const entry = buf.toString('utf8', off, off + len);
    off += len;
    const eq = entry.indexOf('=');
    if (eq > 0) {
      const k = entry.slice(0, eq).toUpperCase();
      const v = entry.slice(eq + 1).trim();
      if (v && !out[k]) out[k] = v;
    }
  }
  return out;
}

function parseFlac(buf) {
  if (buf.length < 8 || buf.toString('latin1', 0, 4) !== 'fLaC') return null;
  const out = { cover: null };
  let off = 4;
  while (off + 4 <= buf.length) {
    const head = buf[off];
    const type = head & 0x7f;
    const len = (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3];
    const s = off + 4;
    const e = Math.min(s + len, buf.length);
    try {
      if (type === 0 && len >= 18) {
        const b = buf.subarray(s, e);
        const sr = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
        const total = (b[13] & 0x0f) * 4294967296 + b.readUInt32BE(14);
        if (sr > 0 && total > 0) out.duration = total / sr;
      } else if (type === 4) {
        const v = readVorbisComment(buf, s, e);
        for (const [k, key] of [['TITLE', 'title'], ['ARTIST', 'artist'], ['ALBUM', 'album'], ['ALBUMARTIST', 'albumArtist'], ['DATE', 'year'], ['TRACKNUMBER', 'track'], ['GENRE', 'genre']]) {
          if (v[k] && !out[key]) out[key] = v[k];
        }
      } else if (type === 6 && !out.cover) {
        let p = s;
        p += 4; // picture type
        const mlen = buf.readUInt32BE(p); p += 4;
        const mime = buf.toString('latin1', p, p + mlen); p += mlen;
        const dlen = buf.readUInt32BE(p); p += 4 + dlen;
        const ilen = buf.readUInt32BE(p); p += 4;
        const img = buf.subarray(p, p + ilen);
        if (img.length > 64) out.cover = { mime: mime.indexOf('png') >= 0 ? 'image/png' : 'image/jpeg', data: img };
      }
    } catch (_) { /* ignore */ }
    if (head & 0x80) break;
    off = e;
  }
  return out;
}

function parseOgg(buf) {
  const out = { cover: null };
  const opus = buf.indexOf('OpusTags');
  const vorbis = buf.indexOf('\x03vorbis', 0, 'latin1');
  let v = null;
  if (opus >= 0) v = readVorbisComment(buf, opus + 8, buf.length);
  else if (vorbis >= 0) v = readVorbisComment(buf, vorbis + 7, buf.length);
  if (!v) return out;
  for (const [k, key] of [['TITLE', 'title'], ['ARTIST', 'artist'], ['ALBUM', 'album'], ['ALBUMARTIST', 'albumArtist'], ['DATE', 'year'], ['TRACKNUMBER', 'track'], ['GENRE', 'genre']]) {
    if (v[k] && !out[key]) out[key] = v[k];
  }
  return out;
}

function parseWav(buf) {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF') return null;
  const out = { cover: null };
  const id3 = buf.indexOf('id3 ', 0, 'latin1');
  if (id3 > 0) {
    const t = parseId3(buf.subarray(id3 + 8));
    if (t) Object.assign(out, { title: t.title, artist: t.artist, album: t.album, cover: t.cover });
  }
  // duree via l'entete fmt (byteRate)
  try {
    let off = 12;
    let byteRate = 0;
    while (off + 8 <= buf.length) {
      const id = buf.toString('latin1', off, off + 4);
      const size = buf.readUInt32LE(off + 4);
      if (id === 'fmt ' && off + 8 + 16 <= buf.length) byteRate = buf.readUInt32LE(off + 8 + 8);
      if (id === 'data') { if (byteRate > 0) out.duration = size / byteRate; break; }
      off += 8 + size + (size % 2);
    }
  } catch (_) { /* ignore */ }
  return out;
}

function walkAtoms(buf, start, end, depth, visit) {
  let off = start;
  while (off + 8 <= end && depth < 8) {
    let size = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    if (!/^[\x20-\x7e©]{2,4}$/.test(type)) return;
    if (size === 1) { size = Number(buf.readBigUInt64BE(off + 8)); }
    else if (size === 0) size = end - off;
    if (size < 8 || off + size > end) return;
    visit(type, off + 8, off + size);
    off += size;
  }
}

// recursive search inside containers (udta / meta ...)
function parseMp4Fixed(buf) {
  const search = (start, end, want, depth) => {
    if (depth > 6) return null;
    let found = null;
    const children = [];
    walkAtoms(buf, start, end, 0, (type, s, e) => children.push([type, s, e]));
    for (const [type, s, e] of children) {
      if (type === want) return [s, e];
      if (['udta', 'meta', 'ilst', 'trak', 'mdia'].includes(type)) {
        const inner = type === 'meta' ? s + 4 : s;
        const r = search(inner, e, want, depth + 1);
        if (r) return r;
      }
    }
    return found;
  };
  if (buf.length < 12 || buf.toString('latin1', 4, 8) !== 'ftyp') return null;
  const out = { cover: null };
  const moov = search(0, buf.length, 'moov', 0);
  if (!moov) return out;
  const mvhd = search(moov[0], moov[1], 'mvhd', 0);
  if (mvhd) {
    const p = mvhd[0];
    const v = buf[p];
    const timescale = v === 1 ? buf.readUInt32BE(p + 20) : buf.readUInt32BE(p + 12);
    const duration = v === 1 ? Number(buf.readBigUInt64BE(p + 24)) : buf.readUInt32BE(p + 16);
    if (timescale > 0 && duration) out.duration = duration / timescale;
  }
  const ilst = search(moov[0], moov[1], 'ilst', 0);
  if (ilst) {
    const keyMap = { '\u00a9nam': 'title', '\u00a9ART': 'artist', '\u00a9alb': 'album', 'aART': 'albumArtist', '\u00a9day': 'year', '\u00a9gen': 'genre' };
    walkAtoms(buf, ilst[0], ilst[1], 0, (type, s, e) => {
      const key = keyMap[type];
      if (!key && type !== 'covr' && type !== 'trkn') return;
      walkAtoms(buf, s, e, 0, (t2, s2, e2) => {
        if (t2 !== 'data') return;
        const payload = buf.subarray(s2 + 8, e2);
        if (type === 'covr' && !out.cover && payload.length > 64) {
          const png = payload[0] === 0x89 && payload[1] === 0x50;
          out.cover = { mime: png ? 'image/png' : 'image/jpeg', data: payload };
        } else if (type === 'trkn' && payload.length >= 4) {
          if (!out.track) out.track = String(payload.readUInt16BE(2));
        } else if (key && !out[key]) {
          out[key] = clean(payload.toString('utf8'));
        }
      });
    });
  }
  return out;
}

const HEAD_BYTES = 12 * 1024 * 1024;

async function readTags(filePath) {
  const ext = (filePath.split('.').pop() || '').toLowerCase();
  let fh;
  try {
    fh = await fs.promises.open(filePath, 'r');
    const stat = await fh.stat();
    const headLen = Math.min(stat.size, HEAD_BYTES);
    const head = Buffer.alloc(headLen);
    await fh.read(head, 0, headLen, 0);
    let res = null;

    if (head.toString('latin1', 0, 3) === 'ID3') {
      res = parseId3(head);
      if (res && !res.duration && ext === 'mp3') res.duration = estimateMp3Duration(head, stat.size);
    }
    if (!res || (!res.title && !res.artist)) {
      let alt = null;
      if (head.toString('latin1', 0, 4) === 'fLaC') alt = parseFlac(head);
      else if (head.toString('latin1', 4, 8) === 'ftyp') alt = parseMp4Fixed(head);
      else if (head.toString('latin1', 0, 4) === 'OggS') alt = parseOgg(head);
      else if (head.toString('latin1', 0, 4) === 'RIFF') alt = parseWav(head);
      if (alt) res = mergeTags(res, alt);
    }
    if (!res || (!res.title && !res.artist)) {
      const tailLen = Math.min(stat.size, 128);
      const tail = Buffer.alloc(tailLen);
      await fh.read(tail, 0, tailLen, stat.size - tailLen);
      const v1 = parseId3v1(tail);
      if (v1) res = mergeTags(res, v1);
    }
    return res || {};
  } catch (_) {
    return {};
  } finally {
    if (fh) try { await fh.close(); } catch (_) {}
  }
}

function mergeTags(a, b) {
  const out = Object.assign({}, a || {});
  for (const k of ['title', 'artist', 'album', 'albumArtist', 'year', 'track', 'genre', 'duration']) {
    if (!out[k] && b && b[k]) out[k] = b[k];
  }
  if (!out.cover && b && b.cover) out.cover = b.cover;
  return out;
}

function estimateMp3Duration(head, fileSize) {
  // first frame sync after the ID3 tag
  let off = 0;
  if (head.toString('latin1', 0, 3) === 'ID3') off = 10 + syncsafe(head, 6);
  for (let i = off; i < Math.min(head.length - 4, off + 200000); i++) {
    if (head[i] === 0xff && (head[i + 1] & 0xe0) === 0xe0) {
      const b2 = head[i + 2];
      const brIdx = (b2 >> 4) & 0x0f;
      const table = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
      const kbps = table[brIdx];
      if (kbps) return Math.round((fileSize * 8) / (kbps * 1000));
    }
  }
  return 0;
}

module.exports = { readTags };
