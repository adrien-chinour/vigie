# Écrire un tableau de bord

Un tableau de bord est un fichier `.tsx` : des panneaux, et une requête SQL par panneau. Il n'y a rien à installer : l'image de
Vigie fournit React, les composants, les types et le compilateur.

## Préparer le dossier

Dans le dossier de votre `compose.yaml` :

```sh
base=https://raw.githubusercontent.com/adrien-chinour/vigie/main/example
for f in compose.dev.yaml Dockerfile .dockerignore tsconfig.json vigie.config.ts; do curl -fsSLO $base/$f; done
mkdir -p dashboards/shop
docker compose -f compose.yaml -f compose.dev.yaml up
```

Vigie compile alors vos pages à chaque enregistrement, et les recharge dans le navigateur. Elle écrit aussi `.vigie/`, qui donne
les types à votre éditeur : ce dossier ne se versionne pas.

```text
vigie/
  compose.yaml, compose.dev.yaml, Dockerfile, .env
  vigie.config.ts            titre, langue, thème
  dashboards/shop/orders.tsx une page
  theme.css                  vos couleurs, facultatif
  public/                    vos icônes, facultatif
```

## Une première page

`dashboards/shop/orders.tsx`, à partir d'événements `order_paid` qui portent `total` et `country` :

```tsx
import {
  bucket,
  defineDashboard,
  filters,
  Grid,
  Link,
  select,
  sql,
  Stat,
  Stats,
  Table,
  TimeSeries,
  toggle,
  useVigie,
} from "@vigie/dashboards";

const countries = sql`
  SELECT DISTINCT data.country::String AS country FROM signals
  WHERE name = 'order_paid' AND ${filters} ORDER BY country`;

export default defineDashboard({
  title: "Commandes",
  project: "shop",
  order: 10,
  variables: {
    country: select("Pays", countries, "Tous les pays"),
    large: toggle("Plus de 100 €"),
  },
  render: ({ country, large }) => <Orders country={country} large={large} />,
});

const euros = (n: number) => n.toLocaleString("fr", { style: "currency", currency: "EUR" });

function Orders({ country, large }: { country: string; large: boolean }) {
  const { link, format } = useVigie();
  const orders = sql<never>`
    FROM signals WHERE name = 'order_paid' AND ${filters}
    ${country ? sql`AND data.country::String = ${country}` : sql``}
    ${large ? sql`AND data.total::Float64 > 100` : sql``}`;
  return (
    <Grid cols={3}>
      <Stats>
        <Stat title="Commandes" query={sql`SELECT count() AS n ${orders}`} better="up" />
        <Stat title="Recette" query={sql`SELECT sum(data.total::Float64) AS n ${orders}`} unit={euros} better="up" />
      </Stats>
      <TimeSeries
        title="Dans le temps"
        span={3}
        query={sql<{ t: number; orders: number }>`SELECT ${bucket} AS t, count() AS orders ${orders} GROUP BY t`}
        labels={{ orders: "Commandes" }}
      />
      <Table
        title="Dernières commandes"
        span={3}
        query={sql<{ at: number; total: number; session: string }>`
          SELECT toUnixTimestamp64Milli(received_at) AS at, data.total::Float64 AS total, session
          ${orders} ORDER BY received_at DESC LIMIT 20`}
        columns={{
          at: { label: "Date", right: false, render: (row) => format.moment(row.at) },
          total: { label: "Total", right: true, render: (row) => euros(row.total) },
          session: {
            label: "Visite",
            render: (row) => row.session && <Link to={link({ session: row.session })}>Voir</Link>,
          },
        }}
      />
    </Grid>
  );
}
```

La page apparaît seule dans le menu du projet, à l'adresse `/p/shop/orders`. Les choix du haut de l'écran (environnement, version, période) et les deux
variables sont dans l'adresse : partager le lien, c'est partager la vue.

## Mettre en ligne

Dans `compose.yaml`, remplacez la ligne `image:` du service `vigie` par `build: .`, puis :

```sh
docker compose up -d --build
```

Une erreur arrête la construction, pas la Vigie qui tourne.

## Déclarer une page

`defineDashboard` reçoit un objet, de type `Dashboard` :

| Champ | Rôle |
|---|---|
| `title` | Le nom dans le menu |
| `project` | Un projet, `"*"` pour tous, ou rien : la page se place alors au-dessus des projets |
| `order` | La place dans le menu, la plus petite d'abord ; 100 par défaut |
| `variables` | Ce que le lecteur peut choisir, de type `Variables` |
| `everyone` | `true` compte aussi [vos propres appareils](#ne-pas-compter-vos-propres-appareils), et retire le choix de la barre du haut. Erreurs et Logs le font |
| `render` | La page. Elle reçoit la valeur des variables |

Une variable (`Variable`) se déclare avec l'une de ces fonctions :

| Fonction | Choix | Valeur reçue |
|---|---|---|
| `select(nom, choix, tous)` | Une liste, écrite ou tirée de la première colonne d'une requête. `tous` nomme le choix vide | Un texte, `""` pour le choix vide |
| `text(nom)` | Un champ libre | Un texte |
| `toggle(nom)` | Une case | Un booléen |

L'adresse d'une page vient de celle de son fichier, à partir de `dashboards/`. Un fichier nommé comme une page d'origine la
remplace : `dashboards/events.tsx`, avec `project: "*"`, remplace Événements partout, et `dashboards/shop/events.tsx`, avec `project: "shop"`, dans ce projet
seulement. Les noms d'origine sont `home`, `audience`, `events`, `sessions`,
`errors`, `performance` et `logs`.

## Écrire une requête

`sql` compose une requête. Une valeur glissée dans le texte voyage à part : elle ne demande pas de guillemets et ne peut pas
modifier la requête. Un autre `sql` s'insère tel quel. Le type entre chevrons décrit une ligne du résultat.

Quatre morceaux se remplissent avec les choix du haut de l'écran :

| Morceau | Ce qu'il devient |
|---|---|
| `filters` | Le projet, l'environnement, la version et la période, sans vos propres appareils |
| `history` | Le projet et l'environnement, sans période ni version, ni vos propres appareils : pour savoir qui est déjà venu |
| `period` | La période seule |
| `bucket` | Le début de la tranche de temps du signal, en millisecondes, à nommer `t` |

`filters` et `history` lisent les colonnes de `signals` : `project`, `env`, `device`, `session`, et pour `filters` `release` et
`received_at`. Après une sous-requête, gardez ces colonnes et nommez-la `signals` :
`FROM (SELECT * FROM signals WHERE …) AS signals WHERE ${filters}`. **Jusqu'à la version 0.4, ce nom n'était pas nécessaire** : sans lui,
une telle requête échoue avec « Unknown expression or function identifier `signals.project` ».

`compile(requête, scope)` rend le texte et les paramètres, de type `Compiled`. Une page n'en a pas besoin ; un test, si. Les
types `Sql`, `Param` et `Scope` décrivent une requête, une valeur, et les choix à l'écran.

Colonnes, pièges et requêtes prêtes à copier : [Interroger](interroger.md).

## Ne pas compter vos propres appareils

Sur un petit projet, vos visites pèsent autant que celles des autres. Ouvrez une de vos sessions et touchez **This is my device**, ou
**C'est mon appareil** en français : ses signaux, passés et à venir, ne comptent plus dans ce projet, dans aucun environnement. Le même
bouton revient en arrière.

- Une case **With my devices**, ou **Avec mes appareils**, apparaît alors dans la barre du haut, pour les compter de nouveau. Elle est
  dans l'adresse de la page.
- Les erreurs et les logs restent complets : une erreur que vous rencontrez est une erreur. L'accueil compte donc toutes les erreurs,
  mais seulement les sessions des autres.
- Vos pages suivent d'elles-mêmes si elles utilisent `filters` ou `history`. Une requête qui nomme elle-même son projet compte tout.
- Une session dont l'appareil est inconnu, par exemple avec `persist: false`, n'a pas ce bouton.
- Un appareil change d'identifiant au bout de 390 jours, ou quand vous videz les données de votre navigateur : marquez-le de nouveau.

## Tous les panneaux

Un second exemple, `dashboards/shop/panels.tsx`, avec un panneau de chaque sorte :

```tsx
import {
  BarList,
  Data,
  defineDashboard,
  Figure,
  filters,
  Frame,
  Funnel,
  Grid,
  Heatmap,
  Histogram,
  Logs,
  Panel,
  signalColumns,
  sql,
  type SignalRow,
  useRows,
} from "@vigie/dashboards";

export default defineDashboard({ title: "Panneaux", project: "shop", render: () => <Panels /> });

const paid = sql<never>`FROM signals WHERE name = 'order_paid' AND ${filters}`;

function Panels() {
  const { rows, error } = useRows(sql<{ sessions: number }>`
    SELECT uniqExactIf(session, session != '') AS sessions FROM signals WHERE ${filters}`);
  return (
    <Grid cols={2}>
      <BarList
        title="Par pays"
        query={sql`SELECT data.country::String AS country, count() AS n ${paid} GROUP BY country ORDER BY n DESC`}
        label={(country) => (country === "FR" ? "France" : country)}
      />
      <Funnel
        title="Du panier au paiement"
        query={sql`
          SELECT name, uniqExact(session) AS n FROM signals
          WHERE name IN ('cart_opened', 'order_paid') AND ${filters}
          GROUP BY name ORDER BY n DESC`}
      />
      <Histogram
        title="Articles par commande"
        name="Commandes"
        query={sql`SELECT data.items::Float64 AS items, count() AS n ${paid} GROUP BY items`}
      />
      <Heatmap
        title="Jour et heure"
        query={sql`
          SELECT toHour(received_at) AS hour, toDayOfWeek(received_at) AS day, count() AS n
          ${paid} GROUP BY hour, day ORDER BY day, hour`}
      />
      <Panel
        title="Dernière commande"
        query={sql<{ data: string }>`SELECT toJSONString(data) AS data ${paid} ORDER BY received_at DESC LIMIT 1`}
      >
        {(orders) => <Data json={orders[0]!.data} />}
      </Panel>
      <Frame title="Sans requête à lui">
        <dl>
          <Figure label="Visites" value={error || (rows?.[0]?.sessions ?? "…")} />
        </dl>
      </Frame>
      <Logs
        title="Derniers signaux"
        span={2}
        query={sql<SignalRow>`
          SELECT ${signalColumns} FROM signals WHERE ${filters} ORDER BY received_at DESC, seq DESC LIMIT 20`}
      />
    </Grid>
  );
}
```

La plupart des panneaux lisent leurs colonnes **dans l'ordre** : la première nomme, la seconde compte.

| Panneau | Ce que rend la requête | Réglages propres |
|---|---|---|
| `Stat` | Une ligne, dont la première colonne est le chiffre. Il se compare seul à la période d'avant | `unit`, `better` (`"up"` ou `"down"`), `alert`, `label`, `note` |
| `TimeSeries` | Une colonne `t` (voir `bucket`), puis une à quatre colonnes de chiffres | `unit`, `labels`, `kind` (`"bar"`, `"area"`, `"line"`), `tone` (`"primary"`, `"destructive"`), `height` |
| `BarList` | Un nom, un montant | `unit`, `label`, `color`, `share` (`false` retire la part du total) |
| `Funnel` | Une étape, un montant, dans l'ordre du parcours | `unit`, `label`, `color` |
| `Histogram` | Un nombre sur l'échelle, un montant | `unit`, `label`, `name`, `tone`, `height` |
| `Heatmap` | Une abscisse, une ordonnée, un montant | `unit` |
| `Table` | N'importe quelles lignes ; 200 au plus sont dessinées | `columns`, `highlight` |
| `Logs` | Les colonnes de `signalColumns` | |
| `Panel` | N'importe quelles lignes, dessinées par la fonction qu'il contient | `small` |
| `Frame` | Rien : le même cadre, sans requête | `small` |

Chaque panneau prend aussi `title`, `span` (le nombre de colonnes occupées) et `actions` (à droite du titre) ; ceux qui ont une
requête prennent `query` et `empty` (le texte sans résultat). Ces derniers s'agrandissent, montrent leur SQL et s'exportent en
CSV. Les propriétés de `Panel` ont pour type `PanelProps`.

- `unit`, de type `Unit`, vaut `"count"`, `"percent"` (0,42 s'écrit 42 %), `"duration"` (des millisecondes) ou une fonction.
- Une colonne de `Table`, de type `Column`, a un `label`, et au besoin `right` et `render`. Un nombre s'aligne à droite sans
  `right`.

La mise en page tient en deux composants. `Grid` range les panneaux en `cols` colonnes, et en une seule sur un téléphone. `Stats`
réunit des `Stat` en un bandeau de la largeur de la page.

## Composer ses propres panneaux

| Export | Rôle |
|---|---|
| `useRows(requête)` | Les lignes d'une requête, de type `Result` : `rows` (`undefined` tant que rien n'est arrivé), `error`, `compiled` |
| `useVigie()` | Ce qui entoure la page, de type `Vigie` : `scope`, `format`, `link`, `messages`, `config`, `view` |
| `Link` | Un lien interne, ouvert sans recharger la page. Son adresse vient de `link(…)` |
| `Figure` | Un libellé et sa valeur, à placer dans un `<dl>` |
| `Data` | Les données d'un signal, reçues en JSON, affichées comme du texte |
| `signalColumns` | Les colonnes d'une ligne de type `SignalRow`, celles de `Logs` |

`link` reçoit une destination, de type `Destination` : `project`, `dashboard`, `session`, `env`, `release`, `period`
(`"1h"`, `"24h"`, `"7d"`, `"30d"`, `"90d"`) et `vars`. Ce que vous ne dites pas reste comme à l'écran, à deux exceptions près :
changer de projet ramène à l'environnement `prod` et à toutes les versions ; changer de page, de projet ou ouvrir une session
oublie les variables.

`format`, de type `Format`, écrit dans la langue de l'instance : `count`, `compact`, `change`, `percent`, `duration`, `timing`,
`score`, `clock`, `date`, `moment` et `ago`.

Pour une page qui sert dans les deux langues, le titre de la page et celui d'une variable peuvent être une fonction, de type `Label` : `title: (m) => m.sessions` prend le
texte dans ceux de Vigie, de type `Messages`.

`react`, `react-dom` et `recharts` s'importent directement. `@vigie/dashboards/ui` donne les composants
[shadcn/ui](https://ui.shadcn.com) dont Vigie est faite ; à la différence du reste, ils peuvent changer d'une version à l'autre.
Une autre bibliothèque demande votre propre `package.json` et son installation dans le `Dockerfile`.

> Ce qu'un signal contient a pu être écrit par n'importe quel visiteur. React l'affiche comme du texte : n'en faites jamais du
> HTML avec `dangerouslySetInnerHTML`, ni l'adresse d'un lien.

## Titre, langue et couleurs

`vigie.config.ts`, où tout est facultatif :

```ts
import { defineConfig } from "@vigie/dashboards/config";

export default defineConfig({
  title: "Ma boutique",
  locale: "fr",
  theme: "theme.css",
});
```

En mode `dev`, relancez Vigie après un changement de ce fichier : `docker compose restart vigie`.

`theme.css` se charge après les couleurs de Vigie, et les redéfinit :

```css
:root {
  --primary: light-dark(#7a3cc2, #b78af0);
  --radius: 0.25rem;
}
```

`light-dark` donne la couleur du mode clair, puis celle du mode sombre. Les autres noms : `--background`, `--foreground`, `--card`,
`--popover`, `--muted`, `--muted-foreground`, `--border`, `--destructive`, `--warn`, et les couleurs des séries, `--event`,
`--log`, `--metric` et `--span`.

## Vos icônes

Vigie s'installe comme une application, sur ordinateur et sur téléphone, dès qu'elle est en HTTPS. Les fichiers posés dans
`public/` remplacent les siens. Les images PNG se lisent sans mot de passe.

| Fichier | Taille | Où il sert |
|---|---|---|
| `favicon.svg` | libre | Onglet et barre du bas |
| `icon-192.png`, `icon-512.png` | 192 et 512 px | Application installée |
| `icon-maskable-512.png` | 512 px, sans transparence, dessin dans le cercle central de 409 px | Android |
| `apple-touch-icon.png` | 180 px, sans transparence | iPhone et iPad |
