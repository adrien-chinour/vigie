# Widgets de téléphone

Quelques chiffres d'un tableau de bord, sur l'écran d'accueil d'un téléphone. Vigie fournit une adresse et un message ;
l'application Claude fabrique le widget.

## Ce qu'il faut

- Vigie en HTTPS, joignable depuis Internet : l'application lit l'adresse sans passer par votre téléphone. Voir
  [Mettre en ligne](exploiter.md#mettre-en-ligne-en-https).
- L'application Claude sur le téléphone.

## Créer un widget

1. Ouvrez un tableau de bord, avec la période et les choix que le widget doit garder.
2. Touchez le bouton au téléphone, en haut de la page.
3. Cochez les panneaux à montrer, huit au plus. Les quatre premiers sont cochés d'avance ; un tableau de lignes ne l'est jamais, car il parle souvent de personnes. Un panneau `Logs` n'est pas proposé.
4. Créez l'adresse, puis scannez le QR code avec le téléphone.
5. Copiez le message affiché et collez-le dans une nouvelle conversation de l'application Claude.

Claude fabrique le widget et dit comment le poser. Le toucher ouvre le tableau de bord, avec son mot de passe.

## Ce que l'adresse donne

L'adresse contient un identifiant impossible à deviner, et **se lit sans mot de passe** : la donner, c'est donner ces chiffres. Elle
ne donne rien d'autre. Les requêtes sont figées à la création ; personne ne peut en envoyer une autre par là.

- Les chiffres sont relus au plus une fois par minute, quel que soit le nombre de lectures.
- Un panneau rend 100 lignes au plus.
- Une instance garde 50 widgets au plus.

`/w/<identifiant>/data` rend les chiffres en JSON : l'adresse peut servir à autre chose qu'à un téléphone, comme un écran mural.

## Retirer un widget

Le même bouton liste les widgets du projet. Supprimer l'un d'eux ferme son adresse aussitôt ; le widget du téléphone n'a plus rien à
lire. Changer un tableau de bord ne change pas les widgets déjà créés : supprimez et recréez. Un appareil
[marqué comme le vôtre](tableaux-de-bord.md#ne-pas-compter-vos-propres-appareils) sort en revanche aussitôt de leurs chiffres, sauf pour
un widget créé avant la version qui l'a permis, ou avec la case « Avec mes appareils » cochée.

## Dans vos propres pages

Tout panneau qui a une requête et un titre en texte peut aller dans un widget. Un seul cas est écarté : une requête qui a reçu
l'heure comme une valeur, par `scope.since` ou `scope.until`, resterait figée à ce moment. Écrivez `${period}` ou `${filters}`.
