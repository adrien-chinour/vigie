# Publier

Une étiquette `vX.Y.Z` publie les trois produits, à la même version. C'est le mainteneur qui la pose.

## Une seule fois

1. **npm** : la première version se publie à la main, car npm ne relie un dépôt qu'à un paquet qui existe.

   ```sh
   npm login
   cd packages/sdk && pnpm publish --access public
   ```

2. **npm** : dans les réglages du paquet `@adrien-chinour/vigie`, ajouter un « Trusted Publisher » GitHub Actions, dépôt
   `adrien-chinour/vigie`, workflow `release.yml`. Aucun jeton n'est gardé dans le dépôt.
   Cocher l'action `npm publish` : seul `npm stage publish` est permis d'office. Le réglage expire s'il ne sert pas dans les
   deux jours, et npm ne le vérifie qu'à la publication : une erreur 404 à cette étape vient de lui. Il se supprime et se
   recrée, puis `gh run rerun <id> --failed` reprend la publication.
3. **GitHub** : après la première image, rendre public le paquet `vigie` du registre (Package settings, Change visibility).

## À chaque version

1. Porter la version dans les trois `package.json` de `packages/`, par une PR.
2. Poser l'étiquette sur `main` : `git tag v0.3.1 && git push origin v0.3.1`.

Le workflow refuse une étiquette qui ne correspond pas aux trois versions, refait les contrôles, puis publie l'image
(amd64 et arm64), les cinq binaires avec leurs empreintes, et le SDK. Une version déjà sur npm est sautée. npm
met quelques minutes à servir une version qu'il vient d'accepter.

## À la main

```sh
pnpm image                                     # l'image, pour cette machine
pnpm binary                                    # le binaire, pour cette machine (`pnpm binary all` : les cinq)
cd packages/sdk && pnpm pack                   # ce qui partirait sur npm
```

## La documentation

`docs/guide/` contient les pages, en Markdown ; leur ordre est dans `scripts/guide/build.ts`. La branche `gh-pages` est publiée
telle quelle : les pages y arrivent par une PR.

```sh
git fetch origin gh-pages
git worktree add -B docs/guide ../vigie-pages origin/gh-pages
pnpm guide ../vigie-pages/docs
cd ../vigie-pages && git add docs && git commit -m "docs: documentation à jour"
git push -u origin docs/guide && gh pr create --base gh-pages --fill
cd - && git worktree remove ../vigie-pages
```
