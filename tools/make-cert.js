'use strict';
// Genere un certificat auto-signe pour servir Walkman en HTTPS sur le reseau local.
// Necessite openssl (fourni avec Git pour Windows). Aucune dependance Node.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const OUT_DIR = path.join(__dirname, '..', 'data', 'tls');
const KEY_FILE = path.join(OUT_DIR, 'key.pem');
const CERT_FILE = path.join(OUT_DIR, 'cert.pem');
const DAYS = 825;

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

function main() {
  const ssl = findOpenssl();
  if (!ssl) {
    console.error('openssl introuvable.');
    console.error('Installe OpenSSL, ou utilise le openssl fourni avec Git pour Windows,');
    console.error('ou genere le certificat ailleurs puis depose les deux fichiers dans :');
    console.error('  ' + OUT_DIR);
    process.exit(1);
  }
  console.log('openssl : ' + ssl.version);

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const ips = lanIPv4();
  const host = os.hostname();
  const alt = ['DNS.1 = localhost', 'DNS.2 = ' + host, 'IP.1 = 127.0.0.1', 'IP.2 = ::1'];
  ips.forEach((ip, i) => alt.push('IP.' + (i + 3) + ' = ' + ip));

  const config = [
    '[req]',
    'distinguished_name = dn',
    'x509_extensions = v3',
    'prompt = no',
    '[dn]',
    'CN = Walkman',
    'O = Walkman local',
    '[v3]',
    'basicConstraints = critical,CA:FALSE',
    'keyUsage = critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage = serverAuth',
    'subjectAltName = @alt',
    '[alt]',
    alt.join('\n'),
    '',
  ].join('\n');

  const cfgFile = path.join(OUT_DIR, 'openssl.cnf');
  fs.writeFileSync(cfgFile, config);

  execFileSync(ssl.bin, [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256',
    '-days', String(DAYS),
    '-keyout', KEY_FILE,
    '-out', CERT_FILE,
    '-config', cfgFile,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const text = tryRun(ssl.bin, ['x509', '-in', CERT_FILE, '-noout', '-subject', '-dates', '-fingerprint', '-sha256']) || '';
  console.log('');
  console.log('Certificat genere :');
  console.log('  cle  : ' + KEY_FILE);
  console.log('  cert : ' + CERT_FILE);
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l) continue;
    if (/^(subject|notBefore|notAfter|sha256)/i.test(l)) console.log('  ' + l.replace(/^(SHA256 Fingerprint)=/i, 'empreinte SHA-256 : '));
  }
  console.log('');
  console.log('Noms couverts :');
  console.log('  localhost, ' + host + (ips.length ? ', ' + ips.join(', ') : ''));
  console.log('');
  console.log('Demarrage :');
  console.log('  node server.js --https ' + (process.env.PORT ? '(PORT=' + process.env.PORT + ')' : ''));
  console.log('');
  console.log('Sur le telephone, ouvre https://<ip-du-pc>:4321 puis accepte l\'avertissement.');
  console.log('Android : Avance > Continuer.  iOS : Continuer > Visiter le site.');
  console.log('L\'invite d\'installation native ne fonctionne qu\'en HTTPS (ou sur localhost).');
}

main();
