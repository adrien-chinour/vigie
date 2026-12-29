# Vigie

Observabilité et analyse d'usage dans un seul outil : événements, logs, erreurs, métriques et durées de tous vos projets dans
une base ClickHouse, lus par des tableaux de bord **écrits en React**.

Le modèle de Grafana (panneaux, variables, période commune), mais chaque tableau de bord est un composant versionné, qui peut
afficher n'importe quoi.

**[La documentation](https://adrien-chinour.github.io/vigie/docs/)** commence d'un dossier vide et montre le premier signal en moins de dix minutes. Elle explique
ensuite [l'architecture](https://adrien-chinour.github.io/vigie/docs/architecture.html), les SDK, les tableaux de bord et l'exploitation.

## Trois produits

| | À quoi il sert | Où il se trouve |
|---|---|---|
| **Le serveur** | Reçoit les signaux, les garde, montre vos tableaux de bord | Image Docker `ghcr.io/adrien-chinour/vigie` |
| **La commande `vigie`** | Interroge une instance depuis un terminal, pour vous et vos agents | Binaire autonome, dans les versions GitHub |
| **Le SDK** | Envoie les signaux d'un projet JavaScript | Paquet npm `@adrien-chinour/vigie` |

## Le serveur

Copiez [`example/`](example), puis :

```sh
cp .env.example .env      # changez les mots de passe
docker compose up -d      # http://localhost:3100
docker compose run --rm --no-deps vigie key shop prod   # VIGIE_KEY va au projet, l'autre ligne dans .env
```

Les pages d'origine (audience, événements, sessions, erreurs, performances, logs) répondent dès le premier signal. HTTPS,
réglages, mises à jour et sauvegardes : [Exploiter](https://adrien-chinour.github.io/vigie/docs/exploiter.html).

### Vos tableaux de bord

Un fichier `.tsx` par page, sans rien à installer : l'image fournit React, les composants et le compilateur.

```tsx
import { bucket, defineDashboard, filters, Grid, sql, Stat, TimeSeries } from "@vigie/dashboards";

const paid = sql<never>`FROM signals WHERE name = 'order_paid' AND ${filters}`;
const perDay = sql<{ t: number; orders: number }>`SELECT ${bucket} AS t, count() AS orders ${paid} GROUP BY t`;

export default defineDashboard({
  title: "Commandes",
  project: "shop",
  render: () => (
    <Grid cols={3}>
      <Stat title="Commandes" query={sql`SELECT count() AS orders ${paid}`} />
      <TimeSeries title="Par jour" span={2} query={perDay} />
    </Grid>
  ),
});
```

La page se recharge à chaque enregistrement, puis se compile dans votre image. Tous les panneaux, les variables et les couleurs :
[Écrire un tableau de bord](https://adrien-chinour.github.io/vigie/docs/tableaux-de-bord.html). Les colonnes et des requêtes à copier :
[Interroger](https://adrien-chinour.github.io/vigie/docs/interroger.html). Quelques chiffres sur un téléphone : [Widgets](https://adrien-chinour.github.io/vigie/docs/widgets.html).

## Le SDK

```sh
npm install @adrien-chinour/vigie
```

[Dans le navigateur](https://adrien-chinour.github.io/vigie/docs/sdk-navigateur.html), il relève seul les visites, les erreurs et les Web Vitals.
[Sur le serveur](https://adrien-chinour.github.io/vigie/docs/sdk-node.html), il relaie ces lots en gardant la clé, et envoie les signaux du serveur. Ce qui est
gardé d'un visiteur : [Vie privée](https://adrien-chinour.github.io/vigie/docs/vie-privee.html).

## La commande `vigie`

```sh
curl -fsSL https://raw.githubusercontent.com/adrien-chinour/vigie/main/install.sh | sh   # Linux, macOS
docker compose run --rm --no-deps vigie token   # le jeton va à la commande, l'autre ligne dans .env
vigie login https://vigie.example               # colle le jeton ; gardé dans ~/.config/vigie/
vigie status
vigie errors shop --new                         # puis vigie error <empreinte>, vigie session <id>
```

Chaque commande, l'import d'un historique et l'usage par un agent : [La commande vigie](https://adrien-chinour.github.io/vigie/docs/commande.html).

## Travailler sur Vigie

- `packages/server`, `packages/cli`, `packages/sdk` : un dossier par produit. `example/` : l'instance à copier.

```sh
vp install
cp example/.env.example example/.env
pnpm dev:db               # ClickHouse, port 8124
pnpm dev                  # http://localhost:3100, avec les pages de example/
pnpm vigie status         # la commande, depuis les sources
```

- `vp run qa` : format, lint, types et tests, sans Docker.
- `pnpm test:integration` : le collecteur, chaque requête des tableaux de bord d'origine sur un vrai ClickHouse (dans une
  base `vigie_test` créée puis supprimée), et la compilation d'un dossier de tableaux de bord.
- `pnpm test:coverage` : les deux ensemble, avec la couverture. Échoue sous 80 % de lignes pour le SDK, la commande et le serveur.
- `pnpm test:e2e` : trajets complets dans le Chrome de la machine, contre de vrais serveurs et une base `vigie_e2e`. Les captures
  d'un échec sont dans `e2e/.results/`.
- `pnpm guide <dossier>` : la documentation en ligne, en HTML, depuis `docs/guide/`. Un test échoue si un export de
  `@vigie/dashboards`, une variable d'environnement ou une commande n'y est pas expliqué. Sa mise en ligne est dans
  [docs/PUBLIER.md](docs/PUBLIER.md#la-documentation).
- Publier : [docs/PUBLIER.md](docs/PUBLIER.md).

Licence MIT.
