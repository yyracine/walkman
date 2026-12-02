# Walkman

Lecteur de musique local : un petit serveur Node (sans aucune dépendance) qui
indexe tes fichiers audio et sert une interface web installable sur le PC **et
sur le téléphone** (PWA). Tout reste sur ton réseau local : aucun compte, aucun
envoi sur Internet.

## Prérequis

- Node.js **18 ou plus** (`node --version`).
- Des fichiers audio dans un dossier : `.mp3`, `.flac`, `.m4a`, `.mp4`, `.aac`,
  `.ogg`, `.oga`, `.opus`, `.wav`, `.webm`.

## Démarrage

```powershell
node server.js                       # dossier par défaut
node server.js "D:\Ma Musique"       # dossier explicite
node server.js --https               # HTTPS (voir plus bas)
$env:PORT=4400; node server.js       # autre port
npm start                            # identique à node server.js
```

Le serveur affiche les adresses à ouvrir :

```
  Sur ce PC      : http://localhost:4321
  Sur le telephone : http://192.168.1.65:4321
```

Sur le téléphone (même Wi-Fi), ouvre l'adresse LAN puis utilise le bouton
**Installer** (icône de téléchargement ambre en haut à droite) pour l'ajouter à
l'écran d'accueil. Sur iPhone, ce bouton ouvre un pas-à-pas (**Partager › Sur
l'écran d'accueil**), Safari n'implémentant pas l'invite automatique. Une fois
installée, l'app s'ouvre en plein écran, sans barre d'adresse.

### Dossier de musique cherché, dans l'ordre

1. argument de la ligne de commande : `node server.js "D:\Musique"`
2. variable d'environnement `MUSIC_DIR`
3. `musicDir` du fichier `config.json` à la racine du projet
4. `~/Music`
5. `./music` (le dossier de démonstration livré avec 4 WAV)

### Réglages

| Variable | Défaut | Effet |
|---|---|---|
| `PORT` | `4321` | port d'écoute (0.0.0.0) |
| `MUSIC_DIR` | – | dossier musical (voir ci-dessus) |
| `WALKMAN_SCAN_CONCURRENCY` | `8` | fichiers analysés en parallèle (1 à 32) |
| `HTTPS` | – | `1` pour servir en HTTPS (= `--https`) |
| `TLS_KEY` / `TLS_CERT` | `data/tls/*.pem` | certificat utilisé en HTTPS |

## HTTPS (pour installer l'app sur le téléphone)

Le navigateur ne propose l'installation native qu'en **contexte sécurisé**
(HTTPS ou `localhost`). Pour l'obtenir sur le téléphone :

```powershell
npm run cert          # génère data/tls/key.pem et data/tls/cert.pem
npm run start:https   # node server.js --https
```

`npm run cert` utilise le `openssl` fourni avec Git pour Windows et couvre
automatiquement `localhost`, le nom de la machine et les adresses IPv4 du réseau
local. Il affiche l'empreinte SHA-256 du certificat (utile pour vérifier sur le
téléphone).

Sur le téléphone, ouvre `https://<ip-du-pc>:4321` puis accepte l'avertissement
(Android : *Avancé → Continuer* ; iOS : *Continuer → Visiter le site*). Le
bouton **Installer** devient alors actif et l'app s'ouvre en plein écran.

Le certificat est **auto-signé** : c'est normal que le navigateur avertisse.
Il est valable 825 jours ; relance `npm run cert` pour le renouveler. Il n'est
jamais versionné (`data/` est ignoré par git) et ne quitte pas ton réseau.

Pour vérifier le certificat en place (sujet, dates, empreinte SHA-256, noms
couverts, URL à approuver) :

```powershell
npm run cert:info     # node server.js --cert-info
```

Les mêmes informations sont affichées au démarrage en mode `--https`, avec un
avertissement si le certificat expire dans moins de 30 jours.

**Si Chrome refuse d'installer l'app** (le service worker n'est pas enregistré
tant que le certificat n'est pas approuvé), fais confiance au certificat sur le
téléphone :

1. télécharge-le depuis `https://<ip-du-pc>:4321/cert.pem` (ou copie
   `data/tls/cert.pem`) ;
2. Android : *Paramètres → Sécurité → Chiffrement et identifiants → Installer
   un certificat → Certificat CA* ; iOS : ouvre le fichier, installe le profil,
   puis *Réglages → Général → Informations → Réglages de confiance des
   certificats* → active **Walkman** ;
3. recharge la page : l'installation native devient disponible.

Sans cette étape, l'app reste utilisable et le bouton **Installer** affiche le
pas-à-pas manuel (ajout à l'écran d'accueil).

La fenêtre d'installation commence par un **diagnostic** qui indique le blocage
rencontré : page en HTTP, service worker refusé (certificat non approuvé, avec
un bouton pour télécharger `cert.pem`), service worker actif mais invite pas
encore proposée, ou navigateur sans installation automatique. Elle affiche
aussi l'état du certificat (jours restants, fin de son empreinte, lien de
téléchargement, ou alerte « expiré »). Toutes ces données viennent d'un seul
appel à `GET /api/diagnostic`.

## Utilisation

- **Morceaux / Albums / Artistes** : navigation, lecture directe.
- **Playlists** : bouton `+` à droite d'un morceau ; création, renommage,
  suppression.
- **File d'attente** : contenu de la lecture en cours, bouton « Vider ».
- **Recherche** (`/`) : titre, artiste, album, genre, insensible aux accents.
- **Lecture** : aléatoire, répétition (tout / titre), volume, clavier
  (`Espace`, `Maj+←/→`, `Échap`) et touches média (Media Session : écran
  verrouillé, Bluetooth).
- **Réanalyser** (icône en haut à droite) : reprend les fichiers ajoutés ou
  modifiés, avec une barre de progression en direct (fichiers analysés /
  total). Les nouveaux fichiers sont détectés par taille + date, les pochettes
  orphelines sont supprimées automatiquement.

## Fichiers et dossiers

```
server.js            serveur HTTP/HTTPS : statique + API + streaming (Range)
lib/tags.js          lecture des métadonnées (ID3v1/v2, FLAC, OGG, MP4, WAV)
lib/library.js       scan, cache disque, extraction des pochettes
lib/config.js        résolution du dossier musical (serveur + diagnostic)
lib/tls.js           openssl, adresses du réseau local, lecture du certificat
public/              interface (HTML/CSS/JS vanilla, service worker, icônes)
data/                données locales, non versionnées :
  library-cache.json   cache des métadonnées (écriture atomique)
  covers/              pochettes extraites, nommées <id>.<jpg|png>
  playlists.json       playlists
  tls/                 certificat auto-signé (npm run cert)
test/                tests sans dépendance (npm test)
tools/make-icons.js  régénère les icônes PNG (npm run icons)
tools/make-cert.js   génère le certificat HTTPS (npm run cert)
tools/doctor.js      diagnostic de l'installation (npm run doctor)
```

## API

| Route | Méthode | Description |
|---|---|---|
| `/api/tracks` | GET | `{ musicDir, count, tracks[] }` |
| `/api/status` | GET | avancement du scan : `{ scanning, done, total, count, elapsedMs, cert }` (`cert` = sujet, jours restants, empreinte) |
| `/api/diagnostic` | GET | état complet en un appel : version, Node, `https`, port, `cert`, dossier musical, nombre de pistes, scan |
| `/cert.pem` | GET | certificat HTTPS public, à approuver sur le téléphone |
| `/api/scan` | POST | réanalyse ; renvoie `{ count, pruned }` |
| `/api/stream/:id` | GET/HEAD | flux audio, supporte `Range` (206) |
| `/api/cover/:id` | GET/HEAD | pochette extraite (jpg/png) |
| `/api/playlists` | GET / POST | liste ; création ou mise à jour |
| `/api/playlists/:id` | DELETE | suppression |

## Tests

```powershell
npm test     # ou : node test/parsers.test.js && node test/library.test.js
```

- `parsers.test.js` : ID3v2 et FLAC sur fichiers synthétiques (titres, album,
  piste, année, pochette, durée).
- `library.test.js` : scan parallèle équivalent au scan séquentiel, fichier
  illisible, tri, cache versionné, rescan sans changement, pochette supprimée,
  fichier retagué, purge des pochettes orphelines.

## Diagnostic

```powershell
npm run doctor            # controle lisible
npm run doctor -- --json  # sortie JSON (scripts, support)
```

Vérifie en une passe : version de Node, dossier musical (et sa provenance),
nombre de fichiers audio, état du cache, pochettes orphelines, port libre,
validité du certificat et couverture des adresses locales, droit d'écriture
dans `data/`, présence d'openssl. Code de sortie `1` s'il reste une erreur
bloquante, `0` sinon (les avertissements ne bloquent pas).

## Arrêt

`Ctrl+C` : le serveur ferme l'écoute, laisse les écritures se terminer et sort
avec le code 0. Si le port est déjà pris, le message indique comment en choisir
un autre.

## Dépannage

| Symptôme | Cause / solution |
|---|---|
| `openssl introuvable` | installe Git pour Windows (il contient openssl) ou OpenSSL, ou dépose `key.pem` + `cert.pem` dans `data/tls/` |
| Le bouton Installer n'apparaît pas | il faut HTTPS (ou `localhost`) : lance `node server.js --https` |
| Avertissement de sécurité sur le téléphone | normal avec un certificat auto-signé : *Avancé → Continuer* |
| Le téléphone ne joint pas le PC | même Wi-Fi, et pare-feu Windows : autoriser Node sur le réseau privé |

## Notes

- **Aucune authentification** : toute machine du réseau local peut lire la
  musique et modifier les playlists. Ne l'expose pas sur Internet.
- La durée des `.ogg` n'est pas calculée (affichée « — »), et celle des `.mp3`
  VBR est estimée à partir du premier frame.
- Les pochettes proviennent des tags audio ; il n'y a pas de recherche
  automatique en ligne.
