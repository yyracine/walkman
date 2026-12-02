'use strict';
// Utilitaires TLS partages : localisation d'openssl, adresses du reseau local
// et lecture d'un certificat (sans openssl, via crypto.X509Certificate).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

function tryRun(bin, args) {
  try {
    return execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (_) {
    return null;
  }
}

// openssl n'est pas forcement dans le PATH (Git pour Windows le cache dans usr/bin)
function findOpenssl() {
  const candidates = ['openssl'];
  const gitCmd = tryRun('where', ['git']) || tryRun('which', ['git']);
  if (gitCmd) {
    const gitExe = gitCmd.split(/\r?\n/)[0].trim();
    if (gitExe) {
      const root = path.dirname(path.dirname(gitExe)); // ...\Git\cmd\git.exe -> ...\Git
      candidates.push(path.join(root, 'usr', 'bin', 'openssl.exe'));
      candidates.push(path.join(root, 'mingw64', 'bin', 'openssl.exe'));
    }
  }
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    if (!base) continue;
    candidates.push(path.join(base, 'Git', 'usr', 'bin', 'openssl.exe'));
    candidates.push(path.join(base, 'OpenSSL-Win64', 'bin', 'openssl.exe'));
    candidates.push(path.join(base, 'OpenSSL-Win32', 'bin', 'openssl.exe'));
  }
  candidates.push('/usr/bin/openssl', '/usr/local/bin/openssl', '/opt/homebrew/bin/openssl');
  for (const bin of candidates) {
    const out = tryRun(bin, ['version']);
    if (out && /^OpenSSL/i.test(out.trim())) return { bin, version: out.trim() };
  }
  return null;
}

function lanIPv4() {
  const out = new Set();
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) out.add(net.address);
    }
  }
  return Array.from(out);
}

// Lit un certificat PEM. Renvoie { subject, san, validFrom, validTo,
// fingerprint, daysLeft } ou { error }.
function certInfo(certPath) {
  let pem;
  try {
    pem = fs.readFileSync(certPath, 'utf8');
  } catch (_) {
    return { error: 'certificat introuvable (' + certPath + ') : lance npm run cert' };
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

module.exports = { findOpenssl, lanIPv4, certInfo };
