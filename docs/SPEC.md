# Vigie : spécification

Version du 2026-12-27. Chaque choix porte un statut :

- **Décidé** : validé par le mainteneur.
- **Proposé** : retenu par défaut, applicable sauf avis contraire.

## 1. But

Un seul endroit pour répondre à deux questions, sur tous les projets :

- **Qu'est-ce qui ne va pas, et pourquoi ?** Erreurs, logs, lenteurs, reliés à la session et à la version concernées.
- **Que font les utilisateurs ?** Parcours, rétention, progression, usage des fonctions.

Deux lecteurs : le mainteneur, par des tableaux de bord qu'il façonne librement, et les agents, en ligne de commande.

**Décidé** : base existante, tout le reste fait maison (SDK, collecteur, tableaux de bord, accès des agents).

### Hors périmètre de la v1

Relecture vidéo de session, traces distribuées complètes, alertes configurables, éditeur visuel de tableaux de bord,
comptes multiples, serveur MCP, compatibilité OpenTelemetry. Les agents tournent sur la machine et ont un terminal : une
commande leur suffit. OpenTelemetry s'ajoutera au collecteur si un projet hors JavaScript en a besoin.

## 2. Vue d'ensemble

```
navigateur ──► serveur du projet ──► collecteur Vigie ──► ClickHouse
  (SDK)         (SDK, relais)          │       ▲
                                       │       │ lecture seule
                                       └── tableaux de bord, commande `vigie`
```

**Proposé** : le navigateur n'appelle jamais Vigie. Il envoie au serveur de son projet, sur la même origine, qui relaie.
On y gagne :

- ni CORS, ni clé publique : la clé d'écriture reste côté serveur ;
- aucune exception à ajouter aux politiques de sécurité (CSP), et moins de blocages par les bloqueurs de publicité ;
- l'adresse IP du visiteur s'arrête au serveur du projet.

### Trois produits

**Décidé** : trois produits, chacun avec sa distribution. Monorepo pnpm, outillé par Vite+ ; les trois portent la même
version.

| Produit | Dossier | Distribution | Technique (proposé) |
|---|---|---|---|
| Serveur : collecteur, API de lecture, tableaux de bord et leur compilateur | `packages/server` | Image Docker `ghcr.io/adrien-chinour/vigie` | Node 24, Hono, React, Vite |
| Commande `vigie`, qui interroge une instance et ne contient aucun serveur | `packages/cli` | Binaires autonomes (Linux, macOS, Windows), `install.sh` | TypeScript, `deno compile` |
| SDK : navigateur, Node, relais, protocole partagé avec le collecteur | `packages/sdk` | Paquet npm `@adrien-chinour/vigie` | TypeScript, sans dépendance |

`example/` est l'instance à copier : `compose.yaml`, `Dockerfile`, configuration et une page. Le binaire n'a que les droits
dont il a besoin : réseau, fichiers, et sept variables d'environnement. Il ne peut lancer aucun programme.

## 3. Modèle de données

**Proposé** : une seule table, `signals`. Tout ce qui arrive est un signal d'une de ces natures :

| `kind` | Sens | `name` | `value` |
|---|---|---|---|
| `event` | Une action ou un fait du produit | `building_placed` | — |
| `log` | Une ligne de journal | `save_retry` | — |
| `error` | Une exception | `TypeError` | — |
| `metric` | Une mesure | `fps`, `web_vital_lcp` | la mesure |
| `span` | Une opération qui dure | `GET /api/save/:id` | la durée en ms |

Une table unique permet de lire une session dans l'ordre, toutes natures mêlées, sans jointure.

### Schéma

```sql
CREATE TABLE vigie.signals (
  project     LowCardinality(String),
  env         LowCardinality(String),
  release     LowCardinality(String),
  source      Enum8('browser' = 1, 'server' = 2),
  kind        Enum8('event' = 1, 'log' = 2, 'error' = 3, 'metric' = 4, 'span' = 5),
  name        LowCardinality(String),
  time        DateTime64(3, 'UTC'),
  received_at DateTime64(3, 'UTC'),
  seq         UInt16,
  device      String,
  session     String,
  subject     String,
  trace       String,
  level       LowCardinality(String),
  value       Nullable(Float64),
  message     String,
  stack       String,
  fingerprint String,
  data        JSON(max_dynamic_paths = 256),
  INDEX session_index session TYPE bloom_filter GRANULARITY 4
) ENGINE = MergeTree
PARTITION BY toYYYYMM(received_at)
ORDER BY (project, kind, name, received_at)
TTL toDateTime(received_at) + INTERVAL 30 DAY DELETE WHERE kind = 'log',
    toDateTime(received_at) + INTERVAL 30 DAY DELETE WHERE kind = 'span',
    toDateTime(received_at) + INTERVAL 90 DAY DELETE WHERE kind = 'metric',
    toDateTime(received_at) + INTERVAL 180 DAY DELETE WHERE kind = 'error',
    toDateTime(received_at) + INTERVAL 365 DAY DELETE
SETTINGS non_replicated_deduplication_window = 1000;
```

- `time` est l'heure du fait, corrigée par le collecteur (section 5) ; `received_at` celle de l'arrivée. Les périodes se
  filtrent sur `received_at`, que le client ne peut pas falsifier.
- `seq` : rang dans le lot, qui départage les signaux d'une même milliseconde.
- `device` : appareil. `session` : chargement de page. `subject` : identifiant opaque qui relie les appareils d'un même
  utilisateur, par exemple un compte de sauvegarde en ligne. `trace` : une requête serveur.
- `data` est plat : nombres, textes, booléens. Dans un `GROUP BY` ou un calcul, un champ se convertit toujours :
  `data.type::String`, `data.x::Nullable(Float64)`.

### Durées de conservation

**Proposé** : logs et durées 30 jours, métriques 90 jours, erreurs 180 jours, événements 365 jours.

### Essai du schéma

Fait le 2026-12-27 sur ClickHouse 26.12.9, conteneur limité à 2 Go, un million de lignes **synthétiques** :

| Mesure | Résultat |
|---|---|
| Mémoire au repos, base vide | 112 Mio |
| Mémoire au repos, après chargement et requête | 130 Mio |
| Pic d'une requête, insertion du million de lignes comprise | 257 Mio |
| Taille sur disque | 14,7 Mio |
| Agrégat sur un champ JSON avec appareils distincts, client compris | 0,09 s |

L'essai a aussi vérifié le rejet d'un lot renvoyé, l'expiration par nature, la sauvegarde par `BACKUP` et les limites du
compte des agents. De vraies données se compriment moins bien et la charge concurrente n'est pas mesurée.

**Proposé** : ClickHouse, version épinglée, conteneur limité à 2 Go, mémoire du serveur plafonnée à 1,5 Go, cache de
marques à 128 Mio, journaux internes gardés 7 jours. Si le serveur ne peut pas céder 2 Go, le repli est Postgres, avec le
même modèle ; seules les requêtes et l'expiration changent.

## 4. SDK

### Usage

```ts
import { createVigie, defineCatalog } from "@adrien-chinour/vigie";

const catalog = defineCatalog({
  building_placed: {
    description: "Un bâtiment vient d'être posé",
    data: { type: "string", level: "number" },
  },
});

const vigie = createVigie({
  project: "shop",
  release: VERSION,
  endpoint: "/api/vigie",
  catalog,
  enabled: () => settings.stats,
});

vigie.event("building_placed", { type: "port", level: 2 });
vigie.error(err, { screen: "city" });
vigie.log.warn("save_retry", { attempt: 2 });
vigie.metric("fps", 58);
```

L'environnement ne se déclare pas : la clé d'écriture le donne.

Côté serveur, `@adrien-chinour/vigie/node` ajoute les durées, les signaux d'une requête et le relais, sans dépendre d'un
framework :

```ts
const vigie = createVigie({ release, endpoint: process.env.VIGIE_URL, key: process.env.VIGIE_KEY });

const status = await vigie.relay(body, clientAddress); // POST /api/vigie
const signals = vigie.request(req.headers);
await signals.span("GET /api/save/:id", () => loadSave(id));
await vigie.flush(); // avant l'arrêt, ou en fin d'invocation Lambda
```

### Comportement


- **File et lots** : envoi toutes les 30 s, quand la page est masquée et à sa fermeture. 150 signaux et 28 Ko par lot au
  plus. À la fermeture, les lots partent ensemble et le navigateur limite leur somme à 64 Ko : les plus récents d'abord, le reste
  attend un éventuel retour sur la page. Une erreur part au bout d'une seconde.
- **Hors ligne** : 600 signaux gardés en mémoire au plus, les plus anciens partent d'abord.
- **Renvoi sans doublon** : un lot reçoit un identifiant à sa constitution. En cas d'échec il est renvoyé tel quel, avec
  le même identifiant, et la base écarte la copie.
- **Refus** : si `enabled()` est faux, rien n'est enregistré ni envoyé et la file est vidée.
- **Sans danger** : aucune méthode ne lève d'exception. Une erreur interne du SDK est ignorée et ne se signale pas
  elle-même. Sans configuration, toutes les méthodes sont sans effet.
- **Limite** : 5 occurrences d'une même erreur et 50 erreurs par session.
- **Poids** : 4 Ko compressés au plus pour la partie navigateur, vérifié par un test.

### Collecte automatique

Chaque élément se désactive par une option :

- `session_start` : écran, tactile, langue, famille de navigateur et de système (jamais le User-Agent complet), et `referrer`, le seul
  nom d'hôte du site d'origine, absent quand c'est le site lui-même, une adresse IP ou rien ;
- `session_end` : durée ;
- `page_view` : gabarit de route, sans identifiant ni paramètres ; le projet fournit la fonction `route` ;
- erreurs non capturées et promesses rejetées ;
- Web Vitals : LCP, INP, CLS.

### Catalogue

`defineCatalog` type les appels : TypeScript refuse un événement absent du catalogue ou un champ mal typé. Il ne fait rien
à l'exécution : le catalogue et ses descriptions restent dans le code du projet, et le collecteur ne le connaît pas.
Sans catalogue, tout nom et tout champ sont admis.

Pour savoir quoi interroger, `vigie catalog <projet>` (section 7) liste ce que le projet a vraiment envoyé, sur 30 jours par défaut
(`--since`).

### Relier navigateur et serveur

Le client HTTP du projet ajoute `vigie.headers()` à chaque appel vers son propre serveur : l'en-tête `x-vigie-session`, ou
rien si l'utilisateur a refusé les statistiques. Le serveur le reporte sur les signaux de la requête, avec une
`trace` neuve par requête. Une erreur serveur apparaît ainsi dans la session qui l'a provoquée.

## 5. Collecte

### Protocole

`POST /ingest/v1`, en-tête `Authorization: Bearer <clé du projet>` :

```json
{
  "id": "k3v9x2m7q1w8",
  "sentAt": 1798405200000,
  "source": "browser",
  "release": "1.4.0",
  "device": "a8f3k2m9x1",
  "session": "q7w2e9r4t1",
  "signals": [
    { "t": 1798405190000, "kind": "event", "name": "building_placed", "data": { "type": "port" } }
  ]
}
```

- Le **projet et l'environnement viennent de la clé**, jamais du corps : un projet ne peut pas écrire dans un autre.
- Un serveur mêle plusieurs visiteurs dans un lot : chacun de ses signaux peut porter sa `session` et sa `trace`.
- L'heure est corrigée du décalage entre `sentAt` et l'heure du serveur, ce qui compense une horloge fausse, si cet
  écart dépasse 5 s. Un signal daté de plus de 7 jours est ramené à cette limite.
- Une enveloppe invalide est refusée (`400`). Un signal invalide est écarté sans refuser les autres.
- Bornes : 200 signaux et 256 Ko par lot, 24 clés par signal, textes de `data` coupés à 160 caractères, messages à 500,
  piles à 8 Ko.
- Réponses : `202` accepté, `400` définitif, `401` clé inconnue, `413` trop grand, `429` et `503` à réessayer. Le SDK jette un lot refusé
  en `400` ou `413`, garde les autres.
- L'identifiant du lot, préfixé par le projet, sert de `insert_deduplication_token`. La base se souvient des 1 000
  dernières insertions, ce qui couvre un renvoi proche, pas un renvoi très tardif.

### Reprise d'un historique

`vigie import <projet> <env> <fichier.jsonl>` envoie à une instance des signaux gardés ailleurs, avec leurs dates : une
ligne JSON par signal, au format du protocole, plus `received_at` (ms), `release`, `source` et, s'ils existent, `device`,
`session` et `subject`. La route `POST /api/import/<projet>/<env>` demande le compte des tableaux de bord (`VIGIE_USER` et `VIGIE_PASSWORD` pour la commande) : une clé
d'écriture ne permet pas de choisir la date de réception.

- Chaque ligne passe les contrôles du protocole ; une ligne refusée est signalée avec son numéro, les autres entrent.
- L'import refuse une période qui contient déjà des signaux. Après une coupure, `--resume` renvoie le fichier : les
  morceaux déjà reçus sont écartés, tant qu'il n'y a pas eu 1 000 insertions entre-temps.
- Les durées de conservation comptent depuis la date d'origine : une métrique de plus de 90 jours sera effacée.
- `scripts/umami/export.sql` écrit ce fichier depuis une base Umami (PostgreSQL), sans pays, ville, titre de page ni identifiant donné
  par l'application.

### Relais

Le relais vérifie la taille, force `source: "browser"`, limite à 120 lots par adresse et par 10 min, puis transmet avec la
clé. Il n'envoie à Vigie ni adresse IP, ni cookie, ni en-tête du visiteur. Vigie muette pendant 2 s donne `503` : le
navigateur garde son lot. Sans clé configurée, le relais répond `204` et le lot est jeté.

### Erreurs

- **Regroupement** : `fingerprint` est calculé par le collecteur à partir du type, du message sans ses parties variables
  (nombres, adresses, empreintes de fichiers) et de la première ligne de pile propre au projet. 
- **Piles lisibles** : `sourceMaps(dossier)`, plugin Vite du SDK, sort les source maps des fichiers publiés. Le serveur du
  projet les donne à Vigie quand il démarre (`vigie.sourceMaps(dossier)`, vers `POST /ingest/v1/maps`) avec sa clé
  d'écriture : le build n'a besoin d'aucun secret. Vigie les range par projet, version et fichier (table `maps`, 180 jours)
  et traduit la pile à la réception : fichier, ligne, et code des cinq premières lignes propres au projet. Le groupe d'une
  erreur ne dépend donc plus du build. Le compte de lecture ne voit pas la table : elle contient les sources.
- Une erreur reçue avant sa source map, ou d'une version plus ancienne que son envoi, garde la pile du build.

## 6. Tableaux de bord

**Décidé** : le modèle de Grafana (panneaux, variables, période commune), écrit en React. Un tableau de bord est du code :

```tsx
// dashboards/shop/orders.tsx
export default defineDashboard({
  title: "Commandes",
  project: "shop",
  variables: { country: select("Pays", ["FR", "BE"], "Tous les pays") },
  render: ({ country }) => {
    const orders = sql<never>`
      FROM signals
      WHERE name = 'order_paid' AND ${filters} ${country ? sql`AND data.country::String = ${country}` : sql``}`;
    return (
      <Grid cols={3}>
        <Stat title="Commandes" query={sql`SELECT count() AS orders ${orders}`} />
        <TimeSeries title="Par jour" span={2} query={sql`SELECT ${bucket} AS t, count() AS orders ${orders} GROUP BY t`} />
        <Panel title="Carte" span={3} query={sql<Point>`SELECT data.lat::Float64 AS lat, … ${orders}`}>
          {(rows) => <OrderMap points={rows} />}
        </Panel>
      </Grid>
    );
  },
});
```

- **Découverte** : tout fichier de `dashboards/` qui exporte un tableau de bord par défaut apparaît dans le menu.
  `project: "*"` le montre dans chaque projet ; sans `project`, il se place au-dessus des projets.
- **Remplacement** : un fichier du même nom qu'un tableau de bord d'origine (`home`, `events`, `sessions`, `errors`, `logs`) le remplace,
  partout ou pour un seul projet (`dashboards/shop/events.tsx`).
- **Composants** : shadcn/ui, copié dans le dépôt, et Recharts pour les courbes. Une instance s'en sert par
  `@vigie/dashboards/ui`, sans garantie de stabilité.
- **Panneaux** : `Stat`, `Stats`, `TimeSeries`, `BarList`, `Histogram`, `Table`, `Funnel`, `Heatmap`, `Logs`, et `Panel` qui donne les lignes à
  n'importe quel composant. Chacun gère l'attente, l'échec, l'agrandissement, la requête lisible et l'export CSV.
- **Requêtes** : à côté du panneau, avec `sql`. Une valeur insérée part toujours à part, comme paramètre ClickHouse.
  `filters` applique projet, environnement, version et période ; `bucket` découpe le temps selon la période ; `history`
  garde le projet et l'environnement sans la période, pour savoir qui est nouveau et qui revient.
- **Ses propres appareils** : marqués depuis une session, ils sortent de `filters` et de `history`, avec les signaux que le
  serveur a envoyés pour leurs sessions. La table `own_devices` (projet, appareil) vaut pour tous les environnements d'un
  projet, le passé compris. Une case de la barre du haut les recompte. Erreurs et Logs restent complets (`everyone`), comme le
  nombre d'erreurs de l'Accueil : une erreur compte, qui que ce soit qui la rencontre.
- **Adresse** : période, version, appareils comptés et variables sont dans l'URL. Une vue se partage par son lien.

Le navigateur envoie donc du SQL au serveur. C'est acceptable parce qu'il faut être connecté, et que le compte ClickHouse
utilisé lit seulement `signals` et `own_devices`, avec les limites de la section 7. L'API n'accepte que du JSON, ce qui empêche un autre site
de se servir du mot de passe retenu par le navigateur.

### Produit et instance

Une instance est un dossier : `vigie.config.ts` (titre, langue, thème), `dashboards/`, `theme.css`, `public/`. Elle n'installe
rien : l'image fournit `@vigie/dashboards`, `@vigie/dashboards/ui`, `@vigie/dashboards/config`, `react`, `react-dom` et
`recharts`, et compile les pages elle-même. Ces noms n'existent pas sur npm. La commande de l'image :

| Commande | Effet |
|---|---|
| `serve` (par défaut) | Lance ce qui a été compilé, ou l'instance standard si le dossier est vide |
| `dev` | Montre les changements en direct ; le dossier est monté sur `/instance` |
| `build` | Écrit `dist/`, dans un `Dockerfile` qui part de l'image. Une erreur arrête la construction |
| `types` | Écrit `.vigie/tsconfig.json` et les types, pour l'éditeur (`dev` et `build` le font aussi) |
| `key`, `token` | Crée une clé d'écriture, un jeton de lecture |

Le serveur ne compile jamais à son démarrage : des pages non compilées sont une erreur, dite au lancement. Sans page à soi,
`VIGIE_TITLE` et `VIGIE_LOCALE` (`en` ou `fr`) règlent l'image.

### Installation comme une application

**Décidé** : les pages s'installent depuis le navigateur (`/manifest.webmanifest`, au titre et à la langue de l'instance).

- Aucun chiffre n'est gardé : le service worker n'ouvre aucun cache et porte seulement l'écran « Pas de connexion ». Il ne
  répond qu'à l'ouverture d'une page sans réseau, après avoir essayé le serveur, qui peut être sur la même machine. Avec un
  réseau il reste à l'écart : c'est le navigateur qui demande le mot de passe.
- Une page déjà ouverte qui perd le réseau montre le même écran à la place de ses chiffres.
- Hors de `assets/`, dont les noms changent avec le contenu, tout est redemandé au serveur : un rechargement suffit après une
  mise à jour.
- Une instance remplace les icônes par des fichiers du même nom dans son dossier `public/`.

### Pages communes à tous les projets

| Page | Répond à |
|---|---|
| Accueil | Quels projets vont bien ou mal en ce moment ? |
| Audience | Combien de visiteurs, d'où entrent-ils, reviennent-ils ? |
| Événements | Que font-ils, dans quel ordre, où abandonnent-ils ? |
| Erreurs | Quoi de neuf, depuis quelle version, combien de personnes touchées ? |
| Session | Que s'est-il passé, dans l'ordre, toutes natures mêlées ? |
| Logs | Recherche par texte, niveau et période |
| Performances | Web Vitals, durées des requêtes, p50 et p95 |
| Explorateur | SQL libre en lecture seule |

Audience compte un visiteur par `device` et une visite par `session`. Une visite sans `device` compte dans les visites, pas dans les
visiteurs ni les retours. La durée d'une visite est la plus grande de ses `session_end` ; sans `session_end`, elle n'entre pas dans la
médiane. Un retour est un visiteur vu deux jours différents, en UTC. Une visite sans `referrer` compte en « Accès direct ». Les chiffres
ne lisent que la période : une visite commencée avant elle y compte aussi en « Accès direct », et en « inconnu » pour le reste.

Performances juge LCP, INP et CLS au 75e centile, avec les seuils de Google (2 500 et 4 000 ms, 200 et 500 ms, 0,1 et 0,25 ; égal au
seuil, dans la meilleure catégorie). Sous 20 mesures, un centile porte la mention « peu de mesures » et n'est pas jugé. Les
opérations du serveur sont triées par temps total. Le tableau par version ne suit pas la version choisie : il sert à les
comparer. Les autres mesures n'ont pas de verdict : Vigie ne sait pas si une valeur haute est bonne.

Accueil, Audience, Événements, Sessions, le déroulé d'une session, Erreurs, Performances et Logs existent. Les autres viennent aux étapes suivantes.

## 7. Accès des agents

La commande `vigie` appelle l'API de lecture. Elle pose les mêmes questions que les pages (`packages/server/src/questions.ts`) : un chiffre
est le même partout.

| Commande | Résultat |
|---|---|
| `vigie status` | État de chaque projet sur 24 h : volume, erreurs, dernière réception |
| `vigie errors <projet> [--new] [--grep]` | Groupes d'erreurs, versions, première et dernière fois |
| `vigie error <empreinte> [--project] [--env]` | Pile, navigateurs, et ce qui a précédé l'erreur dans sa session |
| `vigie session <id>` | Chronologie complète |
| `vigie logs <projet> [--level] [--grep]` | Lignes de journal |
| `vigie perf <projet>` | Web Vitals et leur verdict, puis opérations du serveur les plus coûteuses |
| `vigie compare <projet> <version> <version>` | Écarts d'erreurs, de durées et d'usage |
| `vigie catalog <projet>` | Ce que le projet envoie vraiment, et les champs de ses données |
| `vigie sql "<requête>"` | SQL libre |

Options communes : `--since 7d`, `--env`, `--release`, `--with-mine`, et `--json` pour l'exploitation.

La commande `token` de l'image crée un jeton, dont seule l'empreinte est donnée à Vigie dans `VIGIE_TOKENS` ; il ne permet que de lancer des
requêtes en lecture. `vigie login <url>` le lit sur l'entrée standard et le garde dans `~/.config/vigie/config.json`, lisible
par son seul propriétaire ; il n'est envoyé qu'à cette adresse. `VIGIE_URL` et `VIGIE_TOKEN` le remplacent.

Le SQL libre passe par un compte ClickHouse distinct : lecture seule, tables `signals` et `own_devices`, 10 s,
500 Mo et 10 000 lignes par requête. L'essai a vérifié qu'il ne peut ni écrire, ni lire un fichier ou une adresse
externe, ni relever ses propres limites.

**Injection de consignes** : un visiteur peut glisser un texte dans un message d'erreur pour manipuler un agent. La
commande encadre les valeurs reçues d'une marque tirée au hasard, les annonce comme données non fiables et retire les
caractères de contrôle, qui pourraient effacer ou masquer du texte dans un terminal. C'est une atténuation, pas une garantie : un
agent qui lit Vigie ne doit rien exécuter sur la foi de son contenu.

### Widgets de téléphone

**Décidé** : un tableau de bord donne à Claude de quoi fabriquer un widget pour l'écran d'accueil. Le bouton de la barre du
haut propose les panneaux affichés, puis crée une adresse publique, `/w/<uuid>`, montrée en QR code. Le téléphone y trouve
le message à coller dans Claude. L'application Claude n'offre aucun lien qui remplit une conversation : il faut coller.

- Un widget se rafraîchit seul et ne garde pas de mot de passe : l'adresse est le secret. `GET /w/<uuid>/data` rend les
  chiffres en JSON. Elle se supprime depuis le même bouton.
- Les requêtes sont figées à la création, avec le projet, la version et les choix à l'écran. Seule l'heure avance : la
  requête compilée nomme ses bornes `since` et `until`. Une requête qui a pris l'heure comme valeur n'est pas proposée.
- L'adresse ne reçoit aucun paramètre et passe par le compte de lecture. Un widget interroge la base une fois par minute au
  plus, avec 8 panneaux et 100 lignes par panneau. Il y a 50 widgets au plus.
- Les listes de lignes ne sont pas cochées d'avance, et `Logs` n'est jamais proposé : il raconte ce qu'une personne a fait.
- Le message ne contient aucune valeur reçue d'un navigateur dans son exemple : elles sont inventées. Un titre y est
  cité, sur une ligne.

## 8. Sécurité

- Une clé d'écriture par projet et par environnement (commande `key` de l'image) ; seule son empreinte est donnée à Vigie,
  dans `VIGIE_KEYS`. Retirer la ligne révoque la clé.
- Dix mauvais mots de passe en 10 min bloquent l'adresse jusqu'à la fin de la fenêtre.
- Tableau de bord et API de lecture derrière une authentification HTTP Basic, jeton séparé pour la commande, limité aux
  requêtes. Sans identifiants ni jeton configurés, ces routes répondent `404`.
- Les icônes d'installation, nommées une à une, se lisent sans mot de passe ; le manifeste et les pages, non.
- Les adresses de widgets (section 7) s'ouvrent sans mot de passe ; seul un compte des tableaux de bord en crée et en supprime.
- Seul ce compte marque et retire un appareil (`PUT` et `DELETE /api/devices/<projet>/<appareil>`) ; un jeton de lecture reçoit `403`.
- ClickHouse n'est joignable que sur le réseau interne de l'hébergement.
- Tout texte reçu s'affiche comme du texte.

## 9. Vie privée

Constats tirés de la [page de la CNIL sur la mesure d'audience](https://www.cnil.fr/fr/cookies-solutions-pour-les-outils-de-mesure-daudience),
lue le 2026-12-27. L'exemption de consentement suppose notamment :

- une finalité limitée à la mesure d'audience du site, pour le compte exclusif de l'éditeur ;
- des statistiques anonymes uniquement ;
- aucun recoupement avec d'autres traitements, aucun suivi d'un site à l'autre.

La CNIL recommande 13 mois au plus pour le traceur, sans prolongation à chaque visite, 25 mois pour les données, et
d'informer les utilisateurs.

**Proposé** :

- identifiant d'appareil tiré au hasard, propre à chaque projet, renouvelé au bout de 13 mois ; aucun croisement entre
  projets, ni dans le SDK, ni dans les tableaux de bord ;
- jamais d'adresse IP, d'e-mail, de nom ni de User-Agent complet ;
- un réglage pour couper les statistiques et une page d'information dans chaque projet ;
- option `persist: false` : aucun identifiant gardé d'une visite à l'autre.

**Attention** : lire une session pas à pas ou relier des appareils par `subject` va plus loin que des statistiques
anonymes. Rien ne permet d'affirmer que cet usage est exempté. À chaque instance de décider.

## 10. Exploitation

- **Hébergement** : un conteneur pour Vigie, un pour ClickHouse avec un volume persistant (2 Go de mémoire).
- **Sauvegarde** : `BACKUP` quotidien, 14 copies, essai de restauration avant la fin de l'étape 2. Les copies restent sur
  le même serveur : elles protègent d'une erreur, pas d'une perte du serveur.
- **Santé** : `GET /api/health` vérifie le processus, `GET /api/health/ready` la base.
- **Angle mort** : Vigie partage le serveur de presque tous les projets et tombe avec eux. Une sonde extérieure doit
  surveiller les sites et Vigie. Un Worker Cloudflare planifié est la piste proposée, à l'étape 3.
- **Panne de Vigie** : les projets continuent. Les navigateurs gardent leurs signaux dans la limite de la file ; le reste
  est perdu, ce qui est accepté.

## 11. Contrats

Quatre surfaces sont publiques. Une rupture de l'une d'elles change la version majeure ; tout le reste change librement.

1. Le protocole du collecteur, versionné aussi dans son URL (`/ingest/v1`).
2. Les colonnes de `signals`, dont dépendent les requêtes des instances.
3. Les exports de `@vigie/dashboards` (`packages/server/src/client/index.ts`).
4. Le format de `vigie.config.ts`, les variables d'environnement et les commandes de l'image.

Une instance qui doit modifier le cœur révèle un point d'extension manquant : on ajoute ce point, on ne copie pas le code.

## 12. Suite

- Sauvegarde et restauration documentées.
- Pages Audience, Performances et Explorateur.
- Première publication des trois produits ([PUBLIER.md](PUBLIER.md)).
