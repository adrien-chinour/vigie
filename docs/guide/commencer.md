# Commencer

D'un dossier vide au premier signal affiché, en moins de dix minutes. Tout tourne sur votre machine.

Il vous faut Docker avec Compose, et Node 22 ou plus pour envoyer le premier signal.

## 1. Lancer Vigie

Deux fichiers suffisent : l'un décrit Vigie et sa base ClickHouse, l'autre contient vos réglages.

```sh
mkdir vigie && cd vigie
base=https://raw.githubusercontent.com/adrien-chinour/vigie/main/example
curl -fsSLO $base/compose.yaml
curl -fsSL $base/.env.example -o .env
```

Ouvrez `.env` et changez les trois mots de passe : `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_READER_PASSWORD` et `ADMIN_PASSWORD`.
Faites-le maintenant : la base garde celui de son premier démarrage. Puis :

```sh
docker compose up -d
```

Vigie répond sur <http://localhost:3100>. Connectez-vous avec `ADMIN_USER` et `ADMIN_PASSWORD`. L'accueil est vide : aucun
projet n'a encore écrit.

> Le port 3100 est déjà pris ? Changez `PORT` dans `.env`, relancez `docker compose up -d`, et remplacez 3100 par ce port dans
> toute la suite.

## 2. Donner une clé à un projet

Chaque projet écrit avec sa propre clé. Celle-ci est pour le projet `shop`, dans l'environnement `prod` :

```sh
docker compose run --rm --no-deps vigie key shop prod
```

La commande affiche deux lignes :

```text
VIGIE_KEY=<la clé>
VIGIE_KEYS+=shop:prod:<son empreinte>
```

La première ira dans votre projet, à l'étape suivante. De la seconde, copiez ce qui suit `+=` dans la ligne `VIGIE_KEYS` de
`.env` :

```text
VIGIE_KEYS=shop:prod:<son empreinte>
```

Pour un deuxième projet, ajoutez son empreinte à la suite, après une virgule. Vigie ne garde que des empreintes : une clé
perdue se remplace, elle ne se retrouve pas.

Relancez pour que Vigie lise la clé :

```sh
docker compose up -d
```

## 3. Envoyer un premier signal

Dans un autre dossier, qui tient lieu de projet :

```sh
mkdir ../shop && cd ../shop
npm init -y
npm install @adrien-chinour/vigie
```

Créez-y un fichier `.env`, avec la clé de l'étape 2 :

```text
VIGIE_URL=http://localhost:3100
VIGIE_KEY=<la clé>
```

Et un fichier `premier.mjs` :

```js
import { createVigie } from "@adrien-chinour/vigie/node";

const vigie = createVigie({
  release: "1.0.0",
  endpoint: process.env.VIGIE_URL,
  key: process.env.VIGIE_KEY,
});

vigie.event("order_paid", { total: 42 });
vigie.log.warn("save_retry", { attempt: 2 });
await vigie.flush();
```

Lancez-le :

```sh
node --env-file=.env premier.mjs
```

Rien ne s'affiche, et c'est voulu : le SDK ne gêne jamais le programme qui l'utilise, même quand Vigie ne répond pas.

## 4. Le voir

Rechargez <http://localhost:3100> : le projet `shop` est apparu. Ouvrez-le, puis la page **Events** : `order_paid` y est
compté une fois. La page **Logs** montre `save_retry`.

Rien n'apparaît ? Dans cet ordre :

1. `docker compose ps`, dans le dossier de Vigie : les deux services doivent tourner.
2. La clé de `shop/.env` et l'empreinte de `vigie/.env` doivent venir du même appel à `key`.
3. `VIGIE_URL` doit porter le port choisi dans `vigie/.env`.
4. Vigie doit avoir été relancée après l'ajout de l'empreinte.

L'interface est en anglais. Pour l'avoir en français, ajoutez `VIGIE_LOCALE: fr` sous `environment`, dans `compose.yaml`, et
relancez `docker compose up -d`.

## La suite

- **Brancher votre application.** Dans un navigateur, le SDK relève seul les visites, les erreurs et les temps de chargement.
  Il passe par votre serveur, qui garde la clé : voir [le SDK](https://github.com/adrien-chinour/vigie/blob/main/packages/sdk/README.md).
- **Écrire un tableau de bord** en React et SQL : voir
  [vos tableaux de bord](https://github.com/adrien-chinour/vigie#vos-tableaux-de-bord).
- **Interroger depuis un terminal**, vous ou un agent : voir
  [la commande `vigie`](https://github.com/adrien-chinour/vigie#la-commande-vigie).

Avant d'ouvrir Vigie à d'autres que vous, mettez-la derrière du HTTPS : le compte d'administration passe en clair sinon.
Pour tout arrêter, `docker compose down` ; vos données restent, sauf si vous ajoutez `--volumes`.
