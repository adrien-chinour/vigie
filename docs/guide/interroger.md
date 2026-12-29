# Interroger

Tout est dans une table, `signals`, et s'interroge avec le SQL de ClickHouse : depuis un tableau de bord, ou depuis un terminal
avec [`vigie sql`](commande.md#vigie-sql).

## Les colonnes

| Colonne | Contenu |
|---|---|
| `project`, `env` | Le projet et l'environnement, donnés par la clé |
| `release` | La version de l'application |
| `source` | `browser` ou `server` |
| `kind` | `event`, `log`, `error`, `metric` ou `span` |
| `name` | Le nom du signal ; pour une erreur, son type |
| `time` | Quand il a eu lieu, d'après l'appareil, corrigé |
| `received_at` | Quand Vigie l'a reçu : la date à filtrer |
| `seq` | Son rang dans le lot, pour départager deux signaux de la même milliseconde |
| `device` | L'appareil, d'une visite à l'autre |
| `session` | La visite |
| `subject` | L'utilisateur, si l'application donne un identifiant opaque |
| `trace` | La requête du serveur |
| `level` | `debug`, `info`, `warn` ou `error`, pour un log |
| `value` | La valeur d'une métrique, ou les millisecondes d'une durée |
| `message`, `stack` | Le texte d'un log ou d'une erreur, et la pile d'une erreur |
| `fingerprint` | L'empreinte d'une erreur : la même pour toutes ses répétitions |
| `data` | Les données jointes, en JSON |

Une colonne sans valeur contient un texte vide, sauf `value` qui vaut `NULL`.

## Quatre pièges

**Donnez un type aux champs de `data`.** `data.country` n'en a pas : écrivez `data.country::String`, ou
`data.total::Float64` pour calculer. Sans type, `GROUP BY` échoue.

**Un champ absent devient une valeur vide.** Avec `::Float64` il vaut 0, avec `::String` il vaut `''`, ce qui fausse une moyenne.
Écartez-le : `WHERE isNotNull(data.total)`.

**Ne donnez pas à un résultat le nom d'une colonne.** `SELECT toString(time) AS time … WHERE time > …` filtre sur le texte, pas
sur la date. Choisissez un autre nom.

**Filtrez sur `received_at`.** La table est rangée par `project`, `kind`, `name`, puis `received_at` : une requête qui nomme les
quatre ne lit que ce qu'il faut. `time` vient de l'appareil, et sert à ordonner une session.

## Dans un tableau de bord

`${filters}` écrit pour vous le projet, l'environnement, la version et la période, et écarte
[vos propres appareils](tableaux-de-bord.md#ne-pas-compter-vos-propres-appareils) :

```tsx
sql`SELECT count() AS orders FROM signals WHERE name = 'order_paid' AND ${filters}`
```

`${bucket}` découpe la période en tranches, plus larges quand elle est plus longue :

| Période | 1 heure | 24 heures | 7 jours | 30 jours | 90 jours |
|---|---|---|---|---|---|
| Tranche | 2 min | 1 h | 6 h | 1 jour | 3 jours |

```tsx
sql`SELECT ${bucket} AS t, count() AS orders FROM signals WHERE name = 'order_paid' AND ${filters} GROUP BY t`
```

Une tranche sans signal est absente du résultat. `TimeSeries` la dessine à zéro en barres ou en aires, et laisse un trou dans une
ligne.

`${history}` regarde tout ce qui est gardé. Avec `${period}`, il compte par exemple les appareils jamais vus avant la période, ceux
dont tous les signaux y tombent :

```tsx
sql`
  SELECT count() AS newcomers FROM (
    SELECT device FROM signals WHERE device != '' AND ${history} GROUP BY device HAVING min(${period})
  )`
```

`vigie sql` n'écarte rien d'elle-même. La table `own_devices`, aux colonnes `project` et `device`, contient les appareils marqués :

```sql
SELECT uniqExact(device) AS visitors FROM signals
WHERE project = 'shop' AND device != ''
  AND device NOT IN (SELECT device FROM own_devices WHERE project = 'shop')
```

Pour voir la requête finale d'un panneau, agrandissez-le et ouvrez **Query**, ou **Requête** en français.

## Requêtes prêtes à copier

Elles se lancent telles quelles avec `vigie sql "…"`, en remplaçant `shop` par votre projet.

Ce que le projet envoie, sur sept jours :

```sql
SELECT kind, name, count() AS signals
FROM signals
WHERE project = 'shop' AND received_at > now() - INTERVAL 7 DAY
GROUP BY kind, name ORDER BY signals DESC LIMIT 50
```

Visites et appareils par jour :

```sql
SELECT toDate(received_at) AS day, count() AS visits, uniqExact(device) AS devices
FROM signals
WHERE project = 'shop' AND kind = 'event' AND name = 'session_start' AND received_at > now() - INTERVAL 30 DAY
GROUP BY day ORDER BY day
```

D'où viennent les visiteurs :

```sql
SELECT data.referrer::String AS site, count() AS visits
FROM signals
WHERE project = 'shop' AND kind = 'event' AND name = 'session_start' AND received_at > now() - INTERVAL 30 DAY
GROUP BY site ORDER BY visits DESC LIMIT 20
```

La somme d'un champ, par version :

```sql
SELECT release, count() AS orders, sum(data.total::Float64) AS total
FROM signals
WHERE project = 'shop' AND kind = 'event' AND name = 'order_paid' AND received_at > now() - INTERVAL 30 DAY
GROUP BY release ORDER BY release
```

Les opérations les plus lentes du serveur :

```sql
SELECT name, count() AS calls, round(quantile(0.95)(value)) AS p95_ms, countIf(data.ok::String = 'false') AS failed
FROM signals
WHERE project = 'shop' AND kind = 'span' AND received_at > now() - INTERVAL 1 DAY
GROUP BY name ORDER BY p95_ms DESC LIMIT 20
```

La part des visites qui ont vu une erreur :

```sql
SELECT uniqExactIf(session, kind = 'error') / uniqExact(session) AS part
FROM signals
WHERE project = 'shop' AND session != '' AND received_at > now() - INTERVAL 7 DAY
```

## Les limites

Une requête s'arrête à 10 secondes, 500 Mo de mémoire ou 10 000 lignes rendues. Ajoutez un `LIMIT`, réduisez la période, ou
regroupez. Le compte de lecture ne voit que `signals` et ne peut rien modifier. Pour le reste, la
[documentation de ClickHouse](https://clickhouse.com/docs/sql-reference) fait foi.
