# Vigie

Observabilité et analyse d'usage dans un seul outil : événements, logs, erreurs, métriques et durées de tous vos projets dans
une base ClickHouse, lus par des tableaux de bord **écrits en React**.

Le modèle de Grafana (panneaux, variables, période commune), mais chaque tableau de bord est un composant versionné, qui peut
afficher n'importe quoi. Spécification : [docs/SPEC.md](docs/SPEC.md).

Rien n'est encore publié sur npm ni sur un registre Docker.

## Contenu

- `packages/sdk` : `@adrien-chinour/vigie`, à mettre dans vos projets (navigateur et Node).
- `packages/app` : `@adrien-chinour/vigie-app`, le collecteur, les tableaux de bord et la commande `vigie`.
- `instance` : l'instance standard, d'où vient l'image Docker.
- `docker/clickhouse` : la base, réglée pour 2 Go de mémoire.

## Essayer

```sh
vp install
cp instance/.env.example instance/.env
pnpm key shop dev         # VIGIE_KEY va au projet, l'autre ligne dans VIGIE_KEYS du .env
pnpm dev:db               # ClickHouse, port 8124
pnpm dev                  # http://localhost:3100
```

## Votre instance

Un dépôt à vous, qui dépend de Vigie :

```
package.json              @adrien-chinour/vigie-app, react, react-dom
vigie.config.ts           titre, langue, thème
dashboards/shop/orders.tsx
theme.css                 vos couleurs
about/index.html          facultatif : une page pour tout le monde, sans mot de passe, sous /about/
```

```tsx
import { bucket, defineDashboard, filters, Grid, sql, Stat, TimeSeries } from "@adrien-chinour/vigie-app";

const paid = sql<never>`FROM signals WHERE name = 'order_paid' AND ${filters}`;

export default defineDashboard({
  title: "Commandes",
  project: "shop",
  render: () => (
    <Grid cols={3}>
      <Stat title="Commandes" query={sql`SELECT count() AS orders ${paid}`} />
      <TimeSeries title="Par jour" span={2} query={sql`SELECT ${bucket} AS t, count() AS orders ${paid} GROUP BY t`} />
    </Grid>
  ),
});
```

- `vigie dev` : tableaux de bord mis à jour pendant l'écriture. `vigie build` : tout ce qu'il faut pour tourner, dans `dist/`.
- Un fichier apparaît seul dans le menu. `dashboards/events.tsx` remplacerait la page Événements d'origine.
- `Panel` donne ses lignes à n'importe quel composant React ; `useVigie()` donne les liens, les formats et la période.
- `history` remplace `filters` quand il faut voir au-delà de la période : qui est nouveau, qui revient.
- `Stats` réunit des chiffres en un bandeau ; un `Stat` se compare seul à la période précédente.
- `@adrien-chinour/vigie-app/ui` donne les composants [shadcn/ui](https://ui.shadcn.com) de Vigie, graphiques compris
  (`ChartContainer`, à garnir avec `recharts` ajouté à votre dépôt).

Sans page à vous, l'image standard suffit : `VIGIE_TITLE` et `VIGIE_LOCALE` (`en`, `fr`) la règlent.

## Brancher un projet

1. Créer une clé, poser `VIGIE_URL` et `VIGIE_KEY` sur le serveur du projet.
2. Serveur : une route `POST /api/vigie` qui appelle `vigie.relay(corps, adresse)` et répond le statut rendu.
3. Navigateur : `createVigie({ project, release, endpoint: "/api/vigie", catalog, enabled })`, et `vigie.headers()` sur les
   appels à son propre serveur.
4. Un réglage pour couper les statistiques.

## Interroger depuis un terminal

Pour vous, et pour les agents qui y travaillent :

```sh
vigie token                          # le jeton va à la commande, l'autre ligne dans VIGIE_TOKENS
vigie login https://vigie.example    # colle le jeton ; gardé dans ~/.config/vigie/
vigie status
vigie errors shop --new              # puis vigie error <empreinte>, vigie session <id>
vigie help
```

## Vérifier

- `vp run qa` : format, lint, types et tests, sans Docker.
- `pnpm test:integration` : le collecteur et chaque requête des tableaux de bord d'origine sur un vrai ClickHouse
  (`pnpm dev:db` d'abord), dans une base `vigie_test` créée puis supprimée.

Licence MIT.

## Reprendre un historique

`vigie import <projet> <env> <fichier.jsonl>` envoie à `VIGIE_URL` des signaux gardés ailleurs, avec leurs dates d'origine.
Format et règles : [docs/SPEC.md](docs/SPEC.md), section 5.
