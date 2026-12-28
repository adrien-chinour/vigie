# @adrien-chinour/vigie

Envoie à votre [Vigie](https://github.com/adrien-chinour/vigie) les événements, logs, erreurs, métriques et durées d'une
application JavaScript, dans le navigateur et sous Node. Aucune dépendance, 4 Ko compressés au plus dans le navigateur.

```sh
npm i @adrien-chinour/vigie
```

## Serveur

Le navigateur n'appelle jamais Vigie : il passe par votre serveur, qui garde la clé.

```ts
import { createVigie } from "@adrien-chinour/vigie/node";

const vigie = createVigie({ release: VERSION, endpoint: process.env.VIGIE_URL, key: process.env.VIGIE_KEY });

// POST /api/vigie : body est le texte reçu, le nombre rendu est le statut à répondre.
const status = await vigie.relay(body, clientAddress);

vigie.log.warn("save_retry", { attempt: 2 });
await vigie.flush(); // avant l'arrêt
```

Sans adresse ni clé, rien n'est envoyé et rien n'échoue.

## Navigateur

```ts
import { createVigie, defineCatalog } from "@adrien-chinour/vigie";

const catalog = defineCatalog({
  order_paid: { description: "Une commande vient d'être payée", data: { total: "number" } },
});

const vigie = createVigie({
  project: "shop",
  release: VERSION,
  endpoint: "/api/vigie",
  catalog,
  enabled: () => settings.stats,
});

vigie.event("order_paid", { total: 42 });
```

Début et fin de session, erreurs non capturées et Web Vitals partent sans rien écrire. `vigie.headers()`, sur les appels à
votre serveur, relie ses erreurs à la session du visiteur.

Le début de session porte `referrer` : le nom d'hôte du site d'où vient le visiteur, sans chemin ni paramètre. Avec
`auto: { session: false }`, c'est à vous de l'ajouter si vous le voulez.

Les pages vues demandent l'option `route`, qui ramène une adresse à son gabarit :
`route: (url) => url.pathname.replace(/^\/commande\/.+/, "/commande/:id")`.

## Piles lisibles

`sourceMaps(dossier)`, de `@adrien-chinour/vigie/vite`, sort les source maps des fichiers publiés ; `vigie.sourceMaps(dossier)`, côté
serveur, les donne à Vigie.

Comportement complet : [spécification, section 4](https://github.com/adrien-chinour/vigie/blob/main/docs/SPEC.md).
Licence MIT.
