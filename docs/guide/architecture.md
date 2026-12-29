# Architecture

Vigie reçoit des signaux de vos applications, les garde dans une base ClickHouse, et les rend à des tableaux de bord que vous
écrivez. Cette page montre par où ils passent, ce qui les transforme, et ce qui protège chaque étape.

## Vue d'ensemble

<figure class="schema">
<div class="zone">
<p>Votre application</p>
<div class="rang">
<div class="boite"><b>Navigateur</b> Le SDK relève les signaux et les groupe par lots</div>
<div class="vers">lots, sans clé</div>
<div class="boite"><b>Serveur</b> Il relaie les lots, ajoute ses propres signaux, et garde la clé d'écriture</div>
</div>
</div>
<div class="bas">POST /ingest/v1, avec la clé</div>
<div class="zone vigie">
<p>Vigie</p>
<div class="rang">
<div class="boite"><b>Collecteur</b> Il vérifie, borne, date et range</div>
<div class="vers">écrit</div>
<div class="boite"><b>ClickHouse</b> Une table, <code>signals</code></div>
<div class="vers">lit</div>
<div class="boite"><b>API de lecture</b> Un compte qui ne peut que lire, dans des limites</div>
</div>
</div>
<div class="haut">requêtes SQL, avec un mot de passe ou un jeton</div>
<div class="zone">
<p>Vous</p>
<div class="rang">
<div class="boite"><b>Tableaux de bord</b> En React, dans le navigateur</div>
<div class="boite"><b>Commande <code>vigie</code></b> Pour un terminal ou un agent</div>
<div class="boite"><b>Widgets</b> Quelques chiffres sur un téléphone</div>
</div>
</div>
<figcaption>Les signaux descendent de l'application vers Vigie ; les questions remontent de vous vers la base.</figcaption>
</figure>

Trois produits, qui se mettent à jour séparément :

| Produit | Ce qu'il contient | Où il tourne |
|---|---|---|
| L'image Docker | Le collecteur, l'API de lecture, les pages, le compilateur de vos tableaux de bord | Sur votre machine ou votre serveur, à côté de ClickHouse |
| Le SDK npm | Une entrée pour le navigateur, une pour Node, une pour Vite | Dans vos applications |
| La commande `vigie` | Un seul fichier exécutable, sans aucun code du serveur | Sur votre poste |

Un ancien SDK continue d'écrire dans une Vigie plus récente : le format d'envoi ne change pas sans changer d'adresse.

## Un signal, cinq natures

Tout ce qui entre dans Vigie est un **signal** : une date, une nature, un nom, et ce qui l'accompagne.

| Nature | Ce qu'elle dit | Exemple | Gardée |
|---|---|---|---|
| `event` | Quelque chose a eu lieu | `order_paid`, avec `{ total: 42 }` | 365 jours |
| `error` | Quelque chose a échoué, avec sa pile d'appels | `TypeError` | 180 jours |
| `metric` | Une valeur mesurée | `web_vital_lcp`, 1 840 | 90 jours |
| `log` | Une note de l'application, avec un niveau | `save_retry`, `warn` | 30 jours |
| `span` | Une durée | `POST /orders`, 87 ms | 30 jours |

Les cinq vont dans la même table. Une seule requête peut donc relier une commande, l'erreur qui la suit et le temps qu'a mis le
serveur : ils portent la même session.

## Le trajet d'un signal

<figure class="schema">
<ol class="trajet">
<li><b>Relevé.</b> <code>vigie.event("order_paid", …)</code> pose le signal dans une file, en mémoire. Si l'utilisateur a refusé les statistiques, il n'y entre pas.</li>
<li><b>Groupé.</b> Un lot part toutes les 30 secondes, une seconde après une erreur, et quand la page se ferme.</li>
<li><b>Relayé.</b> Votre serveur reçoit le lot sur sa propre route, y joint la clé et le transmet. Le navigateur ne connaît ni Vigie ni la clé.</li>
<li><b>Vérifié.</b> Le collecteur retrouve le projet et l'environnement d'après la clé, écarte ce qui est mal formé et corrige une horloge décalée.</li>
<li><b>Enrichi.</b> Une erreur reçoit une empreinte, qui réunit ses répétitions. Sa pile est traduite vers vos sources si leur source map est connue.</li>
<li><b>Écrit.</b> Le lot entre dans <code>signals</code> d'un seul coup. Le même lot reçu deux fois n'y est qu'une fois.</li>
<li><b>Lu.</b> Il apparaît dans les pages ouvertes, qui se rafraîchissent toutes les 30 secondes.</li>
</ol>
<figcaption>De l'appel dans la page à l'écran : une minute au plus dans le cas courant.</figcaption>
</figure>

Un lot envoyé par votre serveur suit le même chemin, sans le relais.

### Quand quelque chose ne répond pas

Le SDK ne doit jamais gêner l'application. Une file garde 600 signaux ; au-delà, les plus anciens sont perdus. Un lot qui n'a
pas eu de réponse repart tel quel au prochain envoi, et la base reconnaît une copie. Vigie arrêtée une heure, vous perdez des
signaux, pas des utilisateurs.

## Ce que le collecteur accepte

Le collecteur reçoit des lots écrits par n'importe quel navigateur : il ne leur fait pas confiance.

| Limite | Valeur | Au-delà |
|---|---|---|
| Signaux par lot | 200 | Le lot est refusé |
| Taille d'un lot | 256 Ko | Le lot est refusé |
| Nom d'un signal | 120 caractères, sans caractère de contrôle | Le signal est écarté |
| Champs dans `data` | 24 | Les suivants sont écartés |
| Nom d'un champ | Une lettre, puis lettres, chiffres ou `_`, 32 caractères au plus | Le champ est écarté |
| Ancienneté | 7 jours | La date est ramenée à 7 jours |

Un `release`, un `device`, un `subject` ou un `session` mal formé fait refuser le lot entier : les identifiants ont de 6 à 64
caractères, lettres, chiffres, `_` ou `-` ; une version, 40 au plus.

Ce que dit un signal reste une donnée falsifiable : un visiteur peut envoyer un faux événement. Vigie l'affiche toujours comme
du texte, et ne laisse pas un navigateur se faire passer pour un serveur.

## Comment une pile redevient lisible

<figure class="schema">
<div class="rang">
<div class="boite"><b>Construction</b> Le greffon Vite met les source maps dans un dossier à part, hors des fichiers publiés</div>
<div class="vers"></div>
<div class="boite"><b>Démarrage</b> Votre serveur donne ce dossier à Vigie, avec le numéro de version</div>
<div class="vers"></div>
<div class="boite"><b>Erreur</b> Vigie traduit la pile à sa réception : fichier, ligne et extrait de code</div>
</div>
<figcaption>Vos source maps ne sont jamais publiées, et la construction n'a besoin d'aucun secret.</figcaption>
</figure>

La traduction a lieu une fois, à l'arrivée. Une erreur reçue avant ses source maps garde sa pile d'origine. Mise en place :
[SDK Node](sdk-node.md#lire-les-piles-de-vos-sources).

## Du tableau de bord à la base

Un tableau de bord est un composant React qui contient ses requêtes SQL. La page les envoie telles quelles à `/api/query`, qui
les exécute avec un compte à part :

- il ne lit que les tables `signals` et `own_devices`, celle de vos propres appareils, et ne peut rien écrire ;
- une requête s'arrête à 10 secondes, 500 Mo de mémoire ou 10 000 lignes ;
- une valeur choisie à l'écran voyage à côté du texte de la requête, jamais dedans.

C'est ce qui permet d'écrire du SQL dans une page sans risquer la base. Toute personne connectée peut en revanche lire tous les
projets : une instance a un seul compte.

## Ce qui protège chaque porte

| Porte | Ce qu'il faut présenter | Ce que cela ouvre |
|---|---|---|
| Écriture, `/ingest/v1` | La clé du projet | Écrire dans ce projet et cet environnement, rien lire |
| Pages et API | Le compte d'administration | Tout lire, importer, créer des widgets, marquer ses appareils |
| `/api/query` | Un jeton de lecture, ou le compte d'administration | Lire `signals` et `own_devices`, rien écrire |
| Widget, `/w/…` | Son adresse, impossible à deviner | Les chiffres choisis pour lui |

Vigie ne garde que l'empreinte des clés et des jetons. Elle ne chiffre pas elle-même ses échanges : en ligne, elle se place
[derrière du HTTPS](exploiter.md#mettre-en-ligne-en-https).

## Ce que Vigie ne fait pas

Ni alertes, ni suivi de la résolution des erreurs, ni comptes par personne, ni enregistrement vidéo des sessions. Une instance
tient sur une machine : ClickHouse n'y est pas répliqué, d'où l'importance des
[sauvegardes](exploiter.md#sauvegarder-et-restaurer).

Pour les raisons de ces choix, voir
[la conception](https://github.com/adrien-chinour/vigie/blob/main/docs/SPEC.md).
