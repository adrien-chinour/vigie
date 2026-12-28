# Vigie

Observabilité et analyse d'usage dans un seul outil : événements, logs, erreurs, métriques et durées de tous vos projets dans
une base ClickHouse, lus par des tableaux de bord **écrits en React**.

Le modèle de Grafana (panneaux, variables, période commune), mais chaque tableau de bord est un composant versionné, qui peut
afficher n'importe quoi.

**[Commencer](https://adrien-chinour.github.io/vigie/docs/)** : d'un dossier vide au premier signal affiché, en moins de dix
minutes. Conception : [docs/SPEC.md](docs/SPEC.md).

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

Les pages d'origine (audience, événements, sessions, erreurs, performances, logs) répondent dès le premier signal. `VIGIE_TITLE` et `VIGIE_LOCALE`
(`en`, `fr`) règlent l'image sans rien écrire.

### Vos tableaux de bord

Un dossier à côté du `compose.yaml`, sans rien à installer : l'image fournit React, les composants et le compilateur.

```
vigie.config.ts            titre, langue, thème
dashboards/shop/orders.tsx
theme.css                  vos couleurs
public/                    vos images
```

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

- **Écrire** : `docker compose -f compose.yaml -f compose.dev.yaml up`. Chaque enregistrement se voit dans la page, et
  `.vigie/` donne les types à l'éditeur.
- **Mettre en ligne** : dans `compose.yaml`, `build: .` remplace `image:`. Le `Dockerfile` part de l'image et compile vos
  pages ; une erreur arrête la construction, pas le serveur.
- `react`, `react-dom` et `recharts` s'importent directement. Une autre bibliothèque demande un `package.json` à vous et son
  installation dans le `Dockerfile`.
- Un fichier apparaît seul dans le menu. `dashboards/events.tsx` remplacerait la page Événements d'origine.
- `Panel` donne ses lignes à n'importe quel composant React ; `useVigie()` donne les liens, les formats et la période.
- `history` remplace `filters` quand il faut voir au-delà de la période : qui est nouveau, qui revient.
- `Stats` réunit des chiffres en un bandeau ; un `Stat` se compare seul à la période précédente.
- `@vigie/dashboards/ui` donne les composants [shadcn/ui](https://ui.shadcn.com) de Vigie, graphiques compris
  (`ChartContainer`, à garnir avec `recharts`).

### Vigie comme une application

Le navigateur propose d'installer Vigie, sur ordinateur et sur téléphone, dès qu'elle est en https. Elle porte votre titre et
votre langue. Sans réseau, elle dit qu'il n'y a pas de connexion : aucun chiffre n'est gardé sur l'appareil.

Pour vos propres icônes, posez ces fichiers dans `public/`. Ceux qui manquent restent ceux de Vigie. Les images PNG se lisent
sans mot de passe.

| Fichier | Taille | Où il sert |
|---|---|---|
| `favicon.svg` | libre | Onglet et barre du bas, derrière le mot de passe |
| `icon-192.png`, `icon-512.png` | 192 et 512 px | Application installée |
| `icon-maskable-512.png` | 512 px, sans transparence, dessin dans le cercle central de 409 px | Android, qui découpe l'icône |
| `apple-touch-icon.png` | 180 px, sans transparence | iPhone et iPad |

### Un widget sur votre téléphone

Le bouton au téléphone, en haut d'un tableau de bord, crée une adresse publique qui ne donne que les chiffres choisis. Scannez
le QR code, copiez le message, collez-le dans l'application Claude : elle fabrique le widget. Vigie doit être en https. Le
même bouton supprime l'adresse.

## Le SDK

`npm i @adrien-chinour/vigie`, puis ([détail](packages/sdk/README.md)) :

1. Créer une clé, poser `VIGIE_URL` et `VIGIE_KEY` sur le serveur du projet.
2. Serveur : une route `POST /api/vigie` qui appelle `vigie.relay(corps, adresse)` et répond le statut rendu.
3. Navigateur : `createVigie({ project, release, endpoint: "/api/vigie", catalog, enabled })`, et `vigie.headers()` sur les
   appels à son propre serveur.
4. Un réglage pour couper les statistiques.

## La commande `vigie`

```sh
curl -fsSL https://raw.githubusercontent.com/adrien-chinour/vigie/main/install.sh | sh   # Linux, macOS
docker compose run --rm --no-deps vigie token   # le jeton va à la commande, l'autre ligne dans .env
vigie login https://vigie.example               # colle le jeton ; gardé dans ~/.config/vigie/
vigie status
vigie errors shop --new                         # puis vigie error <empreinte>, vigie session <id>
vigie perf shop                                 # Web Vitals, puis ce qui prend du temps sur le serveur
vigie help
```

Rien à installer à côté. Pour Windows, prendre `vigie-win32-x64.exe` dans les versions GitHub.

`vigie import <projet> <env> <fichier.jsonl>` envoie des signaux gardés ailleurs, avec leurs dates d'origine. Il demande le
compte des tableaux de bord (`VIGIE_USER`, `VIGIE_PASSWORD`). Format : [docs/SPEC.md](docs/SPEC.md), section 5.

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
- `pnpm guide <dossier>` : la documentation en ligne, en HTML, depuis `docs/guide/`. Sa mise en ligne est dans
  [docs/PUBLIER.md](docs/PUBLIER.md#la-documentation).
- Publier : [docs/PUBLIER.md](docs/PUBLIER.md).

Licence MIT.
