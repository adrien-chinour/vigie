# SDK Node

Côté serveur, le même paquet fait trois choses : il relaie les lots des navigateurs, envoie les signaux du serveur, et donne à
Vigie de quoi lire les piles d'erreurs. Il lui faut Node 22 ou plus.

## Installer

```sh
npm install @adrien-chinour/vigie
```

```ts
import { createVigie } from "@adrien-chinour/vigie/node";

export const vigie = createVigie({
  release: "1.0.0",
  endpoint: process.env.VIGIE_URL,
  key: process.env.VIGIE_KEY,
});
```

La clé se crée [une fois par projet et par environnement](commencer.md#donner-une-cle-a-un-projet). Sans adresse ou sans clé,
rien n'est envoyé et rien n'échoue : votre poste de développement peut s'en passer.

| Option | Rôle |
|---|---|
| `release` | Version de l'application. La même que dans le navigateur |
| `endpoint` | L'adresse de Vigie, sans chemin |
| `key` | La clé d'écriture. Elle fixe le projet et l'environnement |
| `catalog` | Types des événements, voir [le catalogue](sdk-navigateur.md#decrire-vos-evenements) |
| `enabled` | Fonction ; `false` coupe les signaux du serveur, pas le relais |

## Relayer les lots du navigateur

Une route `POST` prend le corps reçu, le passe à `relay`, et répond le statut rendu. Avec le seul Node :

```js
import { createServer } from "node:http";
import { createVigie } from "@adrien-chinour/vigie/node";

const vigie = createVigie({
  release: "1.0.0",
  endpoint: process.env.VIGIE_URL,
  key: process.env.VIGIE_KEY,
});

createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/api/vigie") return res.writeHead(404).end();
  let body = "";
  try {
    for await (const chunk of req.setEncoding("utf8")) {
      body += chunk;
      if (body.length > 256 * 1024) return res.writeHead(413, { Connection: "close" }).end();
    }
  } catch {
    return; // Le visiteur a coupé la connexion.
  }
  res.writeHead(await vigie.relay(body, req.socket.remoteAddress ?? "")).end();
}).listen(8080);
```

Le `try` compte : sans lui, une connexion coupée au milieu d'un envoi arrêterait votre serveur.

Le second argument, l'adresse du visiteur, ne sert qu'à limiter son débit : elle n'est ni gardée ni envoyée. Derrière un proxy,
donnez l'adresse que ce proxy vous transmet, sinon tous vos visiteurs partagent la même limite.

| Statut | Sens |
|---|---|
| 202 | Vigie a reçu le lot |
| 204 | Vigie n'est pas configurée, le lot est jeté |
| 400, 413 | Lot mal formé ou trop gros ; le navigateur le jette |
| 429 | Plus de 120 lots en 10 minutes pour cette adresse |
| 503 | Vigie n'a pas répondu en 2 secondes, ou a refusé la clé ; le navigateur réessaiera |

Laissez cette route ouverte sans connexion si vos pages le sont : le SDK du navigateur n'envoie que des signaux.

## Envoyer les signaux du serveur

`event`, `metric`, `log` et `error` sont ceux du [navigateur](sdk-navigateur.md#envoyer-les-votres). S'y ajoutent les durées :

```ts
const orders = await vigie.span("orders.list", () => db.list(), { source: "cache" });

vigie.timing("queue.wait", 87);
```

`span` rend ce que rend la fonction. Il note la durée avec `ok: true` ou `ok: false`, et laisse passer l'erreur : c'est à
celui qui l'attrape de l'envoyer. `timing` prend une durée déjà mesurée, en millisecondes. La page Performances lit les deux.

Donnez à une durée le nom d'une opération, pas d'une adresse : `GET /orders/:id`, et non `GET /orders/1042`.

## Rattacher une requête à sa visite

`vigie.request(headers)` rend les mêmes méthodes, rattachées à la session du visiteur quand le navigateur l'a jointe avec
[`vigie.headers()`](sdk-navigateur.md#relier-le-navigateur-au-serveur). Tous les signaux d'une même requête partagent aussi une
`trace`.

```ts
app.post("/api/orders", async (req, res) => {
  const seen = vigie.request(req.headers);
  try {
    res.json(await seen.span("POST /api/orders", () => createOrder(req.body)));
  } catch (error) {
    seen.error(error);
    res.status(500).end();
  }
});
```

Elle accepte les en-têtes de Node comme ceux de `fetch`.

## Lire les piles de vos sources

Un code publié est réduit : ses erreurs pointent vers `index-Bx3f.js:1:48213`. Avec Vite, deux lignes suffisent. À la
construction :

```ts
import { defineConfig } from "vite";
import { sourceMaps } from "@adrien-chinour/vigie/vite";

export default defineConfig({
  plugins: [sourceMaps("dist-maps")],
});
```

Le greffon produit les source maps et les sort des fichiers publiés. Livrez le dossier `dist-maps` avec votre serveur, qui les
donne à Vigie au démarrage :

```ts
const sent = await vigie.sourceMaps("dist-maps");
```

- `release` doit être le même dans le navigateur et sur le serveur : c'est lui qui relie une pile à sa source map.
- Une erreur reçue avant ses source maps garde sa pile d'origine.
- Vigie les garde 180 jours. `sent` compte les fichiers reçus ; un échec n'arrête pas votre serveur.

## Avant l'arrêt

Les signaux partent par lots, toutes les 30 secondes. Envoyez ce qui reste avant de quitter, ou à la fin d'une fonction sans
serveur :

```ts
process.once("SIGTERM", async () => {
  await vigie.flush();
  process.exit(0);
});
```

## Sans ce SDK

Le format est ouvert : n'importe quel langage peut écrire en HTTP.

```sh
curl -X POST "$VIGIE_URL/ingest/v1" \
  -H "Authorization: Bearer $VIGIE_KEY" \
  -d "{\"id\":\"lot-0001\",\"sentAt\":$(date +%s000),\"source\":\"server\",\"release\":\"1.0.0\",\"signals\":[
    {\"t\":$(date +%s000),\"kind\":\"event\",\"name\":\"backup_done\",\"data\":{\"mb\":120}}]}"
```

Changez `id` à chaque lot : deux lots du même identifiant comptent pour un seul. Le format complet est dans
[la conception](https://github.com/adrien-chinour/vigie/blob/main/docs/SPEC.md), et ses limites dans
[l'architecture](architecture.md#ce-que-le-collecteur-accepte).
