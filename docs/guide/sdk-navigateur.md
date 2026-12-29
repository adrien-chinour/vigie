# SDK navigateur

Il relève les visites, les erreurs et les temps de chargement sans rien écrire, et vos propres événements en une ligne. Moins de
4 Ko compressés, aucune dépendance.

## Installer

```sh
npm install @adrien-chinour/vigie
```

```ts
import { createVigie } from "@adrien-chinour/vigie";

export const vigie = createVigie({
  project: "shop",
  release: "1.0.0",
  endpoint: "/api/vigie",
});
```

`endpoint` est une route **de votre serveur**, jamais l'adresse de Vigie : c'est lui qui garde la clé. Elle s'écrit en quelques
lignes, voir [le relais](sdk-node.md#relayer-les-lots-du-navigateur). Créez un seul `vigie` par page.

## Ce qui part tout seul

| Signal | Quand | Ce qu'il porte |
|---|---|---|
| `session_start` | À l'ouverture | `browser` et `os` (la famille seule), `touch`, `w`, `h`, `dpr`, `lang`, `referrer` (l'hôte du site d'avant, sans chemin) |
| `session_end` | À la fermeture | `secs`, la durée de la visite |
| `page_view` | Quand le gabarit de l'adresse change, si `route` est donné | `path`, le gabarit de l'adresse |
| Une erreur | Exception ou promesse que personne n'a attrapée | Son nom, son message, sa pile, `caught: false` |
| `web_vital_lcp`, `web_vital_inp` | Quand la page est masquée ou fermée | Des millisecondes |
| `web_vital_cls` | De même, si la page a bougé | Un score |

Une session commence au chargement de la page et finit avec elle.

Pour couper une partie de cette collecte, ou toute :

```ts
createVigie({
  project: "shop",
  release: "1.0.0",
  endpoint: "/api/vigie",
  auto: { session: false, errors: true, vitals: false },
});
```

Sans `session`, la page Audience perd la durée des visites, leur provenance, les navigateurs, les langues et les écrans. Les événements que vous envoyez vous-même ne changent pas.

## Compter les pages vues

Une adresse peut contenir le numéro d'une commande ou le nom d'une personne. Le SDK ne la devine pas : donnez-lui de quoi la
ramener à son gabarit.

```ts
createVigie({
  project: "shop",
  release: "1.0.0",
  endpoint: "/api/vigie",
  route: (url) => url.pathname.replace(/^\/orders\/.+/, "/orders/:id"),
});
```

Les navigations d'une application d'une seule page sont suivies aussi.

## Envoyer les vôtres

```ts
vigie.event("order_paid", { total: 42, country: "FR" });
vigie.metric("cart_items", 3);
vigie.log.warn("save_retry", { attempt: 2, message: "Le serveur n'a pas répondu" });
try {
  risky();
} catch (error) {
  vigie.error(error, { step: "payment" });
}
```

| Méthode | Effet |
|---|---|
| `event(nom, données)` | Un événement |
| `metric(nom, valeur, données)` | Une mesure ; une valeur qui n'est pas un nombre fini est ignorée |
| `log.debug`, `log.info`, `log.warn`, `log.error` | Une ligne de log ; `message` y a sa propre colonne |
| `error(erreur, données)` | Une erreur attrapée, avec sa pile |
| `headers()` | L'en-tête à joindre aux appels à votre serveur |
| `flush()` | Envoie sans attendre |

Les données sont un objet à plat : textes, nombres et booléens. Leurs noms commencent par une lettre et ne contiennent que
lettres, chiffres et `_` ; un champ dont le nom contient un tiret est perdu. Un texte est coupé à 160 caractères, un message à 500.

## Décrire vos événements

Un catalogue donne à TypeScript le nom et les données de chaque événement. Une faute de frappe devient une erreur de compilation.

```ts
import { createVigie, defineCatalog } from "@adrien-chinour/vigie";

const catalog = defineCatalog({
  order_paid: {
    description: "Une commande vient d'être payée",
    data: { total: "number", country: "string", coupon: "string?" },
  },
  cart_emptied: { description: "Le panier a été vidé" },
});

const vigie = createVigie({ project: "shop", release: "1.0.0", endpoint: "/api/vigie", catalog });

vigie.event("order_paid", { total: 42, country: "FR" });
vigie.event("cart_emptied");
```

Un champ vaut `string`, `number` ou `boolean`, suivi de `?` s'il est facultatif. Le catalogue sert à la compilation ; rien n'est
vérifié pendant l'exécution, et il n'est pas envoyé à Vigie. Pour voir ce que Vigie a reçu, demandez
[`vigie catalog`](commande.md#vigie-catalog).

## Relier le navigateur au serveur

Joignez `vigie.headers()` aux appels à votre propre serveur. Ses erreurs et ses durées rejoignent alors la session du visiteur.

```ts
await fetch("/api/orders", { method: "POST", headers: vigie.headers(), body });
```

Appelez-la à chaque requête, sans garder le résultat : elle est vide quand l'utilisateur a refusé les statistiques. L'autre
moitié est [côté serveur](sdk-node.md#rattacher-une-requete-a-sa-visite).

## Laisser le choix

```ts
createVigie({
  project: "shop",
  release: "1.0.0",
  endpoint: "/api/vigie",
  enabled: () => localStorage.getItem("stats") !== "off",
});
```

`enabled` est relu à chaque signal et à chaque envoi. Tant qu'il répond `false`, rien n'est relevé, aucun identifiant n'est
créé, et ce qui attendait est jeté. Voir aussi [Vie privée](vie-privee.md).

## Toutes les options

| Option | Par défaut | Rôle |
|---|---|---|
| `project` | obligatoire | Nomme l'identifiant gardé dans le navigateur. Le projet affiché dans Vigie vient de la clé |
| `release` | obligatoire | Version de l'application, 40 caractères au plus : lettres, chiffres, `.`, `+`, `_`, `-` |
| `endpoint` | rien | Votre route. Sans elle, toutes les méthodes sont sans effet |
| `catalog` | rien | Types des événements |
| `enabled` | `() => true` | Le choix de l'utilisateur |
| `auto` | tout | `{ session, errors, vitals }` : la collecte d'office |
| `route` | rien | Gabarit d'une adresse ; allume les pages vues |
| `persist` | `true` | `false` : aucun identifiant d'une visite à l'autre. Personne n'est alors reconnu à son retour |
| `device` | rien | Fonction qui rend l'identifiant que votre application garde déjà, à la place de celui du SDK |
| `subject` | rien | Fonction qui rend un identifiant opaque de l'utilisateur, pour relier ses appareils. Jamais un e-mail ni un nom |

`device` et `subject` rendent de 6 à 64 lettres, chiffres, `_` ou `-`. Toute autre valeur fait refuser le lot entier.

## Ce qui limite l'envoi

- Un lot part toutes les 30 secondes, une seconde après une erreur, et quand la page est masquée ou fermée.
- Une même erreur est envoyée 5 fois au plus par page, et 50 erreurs en tout.
- 600 signaux attendent au plus quand rien ne répond ; au-delà, les plus anciens sont perdus.
