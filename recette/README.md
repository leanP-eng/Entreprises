# Recette isolee VotrIA Prospection

Cette recette ne lit ni ne modifie les donnees de production. Elle demarre sa propre copie de donnees dans `recette/runtime/data`, sur des ports dedies, avec des serveurs Twenty, Apify et BODACC simules.

## Prerequis

- Node.js 20 ou plus.
- Playwright installe separement (outil de test, pas une dependance de l'application).
- Definir `PLAYWRIGHT_MODULE` si Playwright n'est pas resolvable depuis le depot.

## Execution

Depuis la racine du depot :

```powershell
$env:PLAYWRIGHT_MODULE = "C:\chemin\vers\node_modules\playwright"
node recette/tests/add-selected.js
node recette/tests/parcours-commercial.js
node recette/tests/naf-filtres.js
node recette/tests/filtres-complets.js
node recette/tests/listes-destructives.js
node recette/tests/exports-details.js
node recette/tests/twenty-erreurs.js
```

Par defaut, l'application testee est la racine du depot. Pour tester une copie isolee, definir `VOTRIA_APP_DIR` vers le dossier contenant `server.js`.

## Garde-fous

- Les ports 3100, 3201, 3202 et 3203 sont utilises ; le port 3000 de production est refuse.
- Les donnees de la recette restent sous `recette/runtime`, exclu de Git.
- Aucun appel de creation reel n'est envoye a Twenty.
- Aucun run Apify payant n'est declenche.
- Les journaux et captures sont ecrits dans `recette/artifacts`, exclu de Git.

## Tests backend sans dependance

Depuis la racine du depot :

```powershell
node test-csv.js
node test-quality.js
node test-integration.js
node test-twenty.js
```
