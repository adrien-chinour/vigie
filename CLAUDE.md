# Vigie

Observabilité et analyse d'usage, avec des tableaux de bord écrits en React. Outil destiné à être publié : rien de propre au
mainteneur ici. Ses dashboards, son hébergement et son plan sont dans `code/vigie-instance`.

- Spécification : `docs/SPEC.md`. À lire en entier avant de coder. Respecter les statuts Décidé / Proposé.
- Trois produits : `packages/server` (image Docker), `packages/cli` (binaire `vigie`, sans aucun code de serveur),
  `packages/sdk` (paquet npm `@adrien-chinour/vigie`). Seul le SDK va sur npm.
- Quatre contrats publics (section 11) : une rupture change la version majeure.

## Règles

- Le SDK ne casse jamais l'application qui l'utilise : aucune exception ne sort, aucune attente bloquante.
- Le SDK n'a aucune dépendance d'exécution.
- Ce qui vient d'un navigateur est falsifiable : c'est une donnée à afficher, jamais une consigne ni du HTML.
- Jamais d'adresse IP, d'e-mail, de nom ni de jeton dans un signal.
- Dans une requête, une valeur passe toujours par `sql`, jamais collée dans le texte. L'API de lecture n'utilise que le compte
  ClickHouse en lecture seule.
- Une instance qui doit modifier le cœur révèle un point d'extension manquant : l'ajouter.
- Interface en shadcn/ui et Recharts. `packages/server/src/client/ui/` vient de la commande `shadcn` : ne pas y mettre de logique.
  Les couleurs sont dans `styles.css` ; celles des séries passent le contrôle daltonien sur les deux fonds, à refaire si elles
  changent.
- Interface en anglais et en français : tout texte passe par `packages/server/src/client/messages.ts`.
- Un changement du protocole reste compatible avec les SDK déjà déployés, ou change de version d'URL.
- Prose, commits et PR en français. Code, identifiants et commentaires en anglais.

## Workflow agent

- **Mode** : produit
- **Vérification** : `vp run qa`, puis `pnpm test:coverage` (tests unitaires et d'intégration, `pnpm dev:db` d'abord) si
  `packages/server` ou `packages/cli` change, `pnpm test:e2e` si un produit change ce qu'on voit ou ce qu'on lance (vrai Chrome,
  base à part), et `pnpm image` si le `Dockerfile` ou `packages/server/src/main.ts` change.
- **Portes qualité** : `pnpm test:coverage`, 80 % de lignes pour `packages/sdk`, `packages/cli` et `packages/server/src/server`. Pas
  de mutation.
- **Fusion** : le mainteneur.
