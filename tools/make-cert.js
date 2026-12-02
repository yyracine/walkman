'use strict';
// Genere un certificat auto-signe pour servir Walkman en HTTPS sur le reseau local.
// Necessite openssl (fourni avec Git pour Windows). Aucune dependance Node.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const tls = require('../lib/tls');

const OUT_DIR = path.join(__dirname, '..', 'data', 'tls');
const KEY_FILE = path.join(OUT_DIR, 'key.pem');
const CERT_FILE = path.join(OUT_DIR, 'cert.pem');
const DAYS = 825;

function main() {
  const ssl = tls.findOpenssl();
  if (!ssl) {
    console.error('openssl introuvable.');
    console.error('Installe OpenSSL, ou utilise le openssl fourni avec Git pour Windows,');
    console.error('ou genere le certificat ailleurs puis depose les deux fichiers dans :');
    console.error('  ' + OUT_DIR);
    process.exit(1);
  }
  console.log('openssl : ' + ssl.version);

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const ips = tls.lanIPv4();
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

  const info = tls.certInfo(CERT_FILE);
  console.log('');
  console.log('Certificat genere :');
  console.log('  cle  : ' + KEY_FILE);
  console.log('  cert : ' + CERT_FILE);
  if (info.error) {
    console.log('  (' + info.error + ')');
  } else {
    console.log('  sujet          : ' + info.subject);
    console.log('  valide jusqu au: ' + info.validTo.toISOString().slice(0, 10) + '  (' + info.daysLeft + ' jours)');
    console.log('  empreinte      : ' + info.fingerprint);
  }
  console.log('');
  console.log('Noms couverts :');
  console.log('  localhost, ' + host + (ips.length ? ', ' + ips.join(', ') : ''));
  console.log('');
  console.log('Demarrage :');
  console.log('  node server.js --https' + (process.env.PORT ? '   (PORT=' + process.env.PORT + ')' : ''));
  console.log('');
  console.log('Sur le telephone, ouvre https://<ip-du-pc>:4321 puis accepte l\'avertissement.');
  console.log('Android : Avance > Continuer.  iOS : Continuer > Visiter le site.');
  console.log('L\'invite d\'installation native ne fonctionne qu\'en HTTPS (ou sur localhost).');
}

main();
