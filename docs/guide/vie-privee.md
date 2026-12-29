# Vie privée

Ce que Vigie garde d'un visiteur, ce qu'elle ne garde jamais, et ce qu'il vous revient de décider. Cette page décrit le
comportement du logiciel ; elle ne remplace pas un avis juridique.

## Ce qui est gardé

| Donnée | Détail | Combien de temps |
|---|---|---|
| Un identifiant de visite | Tiré au hasard à chaque chargement de page | Avec les signaux |
| Un identifiant d'appareil | Tiré au hasard, gardé dans le navigateur (`localStorage`) | 390 jours, sans prolongation à chaque visite |
| L'appareil | Famille du navigateur et du système, taille de la fenêtre, densité de l'écran, écran tactile, langue | 365 jours |
| La durée de la visite | En secondes | 365 jours |
| Les temps de chargement | Les Web Vitals de la page | 90 jours |
| Les erreurs que personne n'a attrapées | Leur nom, leur message et leur pile | 180 jours |
| Le site d'avant | Son nom d'hôte, jamais l'adresse complète | 365 jours |
| Vos propres signaux | Ce que votre code y met | [30 à 365 jours](exploiter.md#duree-de-conservation) |

Les données restent dans votre base. Vigie n'envoie rien à personne, ni à ses auteurs.

## Ce qui n'est jamais gardé

- **L'adresse IP.** Le relais s'en sert en mémoire pour limiter le débit, puis l'oublie.
- **Le `User-Agent` complet**, réduit à deux mots, comme `firefox` et `linux`.
- **L'adresse des pages**, sauf si vous donnez une fonction `route`, et alors seulement ce qu'elle rend. La pile d'une erreur peut
  toutefois citer l'adresse d'une page, si l'erreur vient d'un script écrit dans cette page.
- **Ce que l'utilisateur tape, clique ou voit.** Il n'y a ni enregistrement d'écran, ni collecte des formulaires.

Le SDK n'écrit aucun cookie. Vos propres serveurs et votre proxy peuvent, eux, garder les adresses IP dans leurs journaux.

## Ce que vous décidez

**Le choix du visiteur.** L'option `enabled` est relue à chaque signal. Tant qu'elle répond `false`, aucun identifiant n'est créé et
rien de nouveau n'est relevé. À vous d'afficher ce choix et de le retenir.
Un refus donné après une première visite n'efface pas l'identifiant déjà créé : retirez-le avec
`localStorage.removeItem("vigie.shop")`, où `shop` est votre `project`.

**L'identifiant d'appareil.** Il sert à savoir qui revient. `persist: false` s'en passe : les visites restent comptées, mais sans visiteur : on ne sait plus combien de personnes viennent, ni qui revient.

**Le contenu de vos signaux.** Vigie ne les relit pas. N'y mettez ni nom, ni e-mail, ni adresse, ni jeton. Le message d'une erreur
peut en contenir à votre insu, par exemple s'il cite une saisie : corrigez-le à la source.

**L'identifiant d'utilisateur.** `subject` relie les appareils d'une même personne. Donnez-lui une valeur opaque, propre à cet usage,
et non un e-mail ni son empreinte, qui se devine.

**Vos propres appareils.** Ceux que vous
[marquez comme les vôtres](tableaux-de-bord.md#ne-pas-compter-vos-propres-appareils) sont gardés dans une table à part, sans durée
limite : le projet et l'identifiant d'appareil, rien d'autre. Leurs signaux restent dans la base.

**La durée.** Les durées d'origine [se raccourcissent](exploiter.md#duree-de-conservation).

**Qui lit.** Une instance a un seul compte, qui voit tous les projets. Un [widget](widgets.md#ce-que-l-adresse-donne) se lit sans mot de
passe.

## Répondre à une demande

Un visiteur peut demander ce que vous gardez de lui, ou son effacement. Il lui faut son identifiant d'appareil : dans la console de
son navigateur, sur votre site, avec le nom donné à l'option `project` :

```js
localStorage.getItem("vigie.shop")?.split(".")[0];
```

Ce que Vigie garde de cet appareil :

```sh
vigie sql --json "SELECT received_at, session, kind, name, message, toJSONString(data) AS data_json FROM signals WHERE device = '<identifiant>' ORDER BY received_at LIMIT 1000"
```

Pour l'effacer, avec le compte d'écriture :

```sh
docker compose exec -T clickhouse clickhouse-client -q "DELETE FROM vigie.signals WHERE device = '<identifiant>'"
```

Si vous l'aviez marqué comme le vôtre, retirez aussi cette marque, par le bouton de l'une de ses sessions, avant d'effacer.

Les signaux de votre serveur ne portent pas l'appareil, mais la visite : relevez d'abord les `session` de cet appareil et effacez-les
de même. Vos sauvegardes gardent une copie tant que vous ne les supprimez pas.

## En une phrase pour votre site

Un point de départ, à adapter à ce que vous envoyez vraiment :

> Nous mesurons l'usage de ce site avec un outil que nous hébergeons. Il garde un identifiant tiré au hasard, le type de votre
> navigateur et les actions faites ici, pendant treize mois au plus. Il ne garde ni votre adresse IP, ni votre nom, et ne transmet rien à
> d'autres. Vous pouvez le refuser à tout moment.
