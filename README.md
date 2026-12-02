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
server.js            serveur HTTP : statique + API + streaming (Range)
lib/tags.js          lecture des métadonnées (ID3v1/v2, FLAC, OGG, MP4, WAV)
lib/library.js       scan, cache disque, extraction des pochettes
public/              interface (HTML/CSS/JS vanilla, service worker, icônes)
data/                données locales, non versionnées :
  library-cache.json   cache des métadonnées (écriture atomique)
  covers/              pochettes extraites, nommées <id>.<jpg|png>
  playlists.json       playlists
test/                tests sans dépendance (npm test)
tools/make-icons.js  régénère les icônes PNG (npm run icons)
```

## API

| Route | Méthode | Description |
|---|---|---|
| `/api/tracks` | GET | `{ musicDir, count, tracks[] }` |
| `/api/status` | GET | avancement du scan : `{ scanning, done, total, count, elapsedMs }` |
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

## Arrêt

`Ctrl+C` : le serveur ferme l'écoute, laisse les écritures se terminer et sort
avec le code 0. Si le port est déjà pris, le message indique comment en choisir
un autre.

## Notes

- **Aucune authentification** : toute machine du réseau local peut lire la
  musique et modifier les playlists. Ne l'expose pas sur Internet.
- La durée des `.ogg` n'est pas calculée (affichée « — »), et celle des `.mp3`
  VBR est estimée à partir du premier frame.
- Les pochettes proviennent des tags audio ; il n'y a pas de recherche
  automatique en ligne.
