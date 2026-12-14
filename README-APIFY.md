# NIX3S + Apify en local

Cette version ajoute **Ma liste** à `registre-entreprises.html` : sauvegarde des résultats de recherche par SIREN, consultation des coordonnées et de leurs sources, sélection de 1 à 10 entreprises, recherche Apify plafonnée, vérification humaine et export CSV. La recherche d'entreprises et les fonctions CSV d'origine restent présentes.

## Démarrage local

Node.js 20 ou plus récent suffit ; aucune dépendance à installer.

1. Appliquer `registre-entreprises.patch` à une copie autorisée de `NIX3S/Entreprises` et placer `server.js`, `enrichment-ui.js`, `enrichment-ui.css` à la racine. Placer le dossier privé `data/` à la racine pour retrouver les 49 entreprises du CSV d'origine et les 10 audits.
2. Démarrer `node server.js`, puis ouvrir `http://127.0.0.1:3000`. Aucun mot de passe n'est demandé.

Si le serveur a été lancé depuis une session Codex qui bloque les connexions sortantes, les recherches Apify échouent sans modifier la liste. Sous Windows, démarrer `node server.js` depuis une fenêtre de commande normale du PC, puis garder cette fenêtre ouverte. Le lanceur `Demarrer-NIX3S.cmd` livré séparément pour ce workspace effectue cette étape en double-clic.

La liste est enregistrée dans `data/companies.json`. Le fichier initial `data/seed.json` contient 49 sociétés et les résultats déjà vérifiés de la recette : 5 « Confirmé », 4 « À vérifier », 1 « Introuvable ». Les 39 autres sont « Non recherché ». La recherche Apify n'est pas requise pour voir ces données.

## Activer Apify

Dans Apify Console, ouvrir **Settings → API & Integrations**, créer une clé API (de préférence limitée à l'exécution de l'Actor `nFJndFXA5zjCTuudP`), puis la coller **une seule fois** dans « Connecter Apify » de l'application locale. Il ne faut pas la publier dans cette conversation. Elle est enregistrée dans `data/apify-settings.json` sur ce PC, jamais dans le HTML ou le JavaScript envoyé au navigateur. Ne pas publier ni synchroniser ce dossier de données.

L'écran affiche séparément « clé enregistrée » et « connexion Apify vérifiée ». Le champ reste vide après enregistrement pour ne pas réafficher la clé. Le bouton « Tester la connexion » appelle `GET /v2/users/me` sans lancer d'Actor ni facturer une recherche. L'enrichissement est désactivé si la connexion n'est pas vérifiée.

Le plafond technique est fixé à 0,50 $ par run, minimum actuellement imposé par cet Actor et autorisé par l'utilisateur le 28/10/2026. Le coût attendu d'une page au tarif gratuit constaté est d'environ 0,00455 $ ; le plafond n'est pas le montant automatiquement facturé. Aucun run n'est lancé lors de l'enregistrement de la clé.

Le bouton demande une confirmation avant chaque run. Vous pouvez sélectionner de 1 à 10 entreprises, à raison d'une page de résultats par société. Tous les compléments Apify payants sont désactivés dans l'entrée de l'Actor. Le tarif actuel du plan gratuit est de 0,0045 $ par page plus 0,00005 $ de démarrage, sous réserve de changement par Apify. Le crédit gratuit de 4,80 $ est celui constaté après le test du 25 octobre 2026 ; l'application ne peut pas garantir qu'il est toujours disponible. Il faut vérifier le solde du compte Apify avant l'activation du jeton ou un nouveau run.

Une recherche Google produit uniquement des **pistes**, conservées par SIREN. Aucun téléphone, site ou e-mail n'est ajouté automatiquement. Le statut « Confirmé » demande une URL de contrôle de l'identité et une URL de source pour chaque coordonnée remplie. Une erreur Apify ou une réponse partielle ne modifie pas les statuts.

Le serveur démarre l'Actor, suit son statut par son numéro d'exécution, puis lit son dataset. Il ne maintient plus une seule connexion ouverte pendant toute la recherche. Si le suivi ou la lecture du dataset échoue, le numéro d'exécution est affiché pour vérification dans Apify avant toute nouvelle tentative, afin d'éviter un second run facturé par erreur.

Diagnostic du 28/10/2026 : Apify indique `minimalMaxTotalChargeUsd = 0.5` pour cet Actor. L'ancien plafond de 0,01 à 0,05 $ provoquait un refus HTTP 400 avant démarrage du run. Le plafond corrigé de 0,50 $ est affiché avant chaque confirmation.

## Accès

L'application écoute seulement sur `127.0.0.1` : elle est accessible depuis **ce PC uniquement**. C'est la raison pour laquelle elle n'a pas de mot de passe. Le petit serveur local sert à garder le jeton Apify hors de la page HTML et à enregistrer la liste entre deux ouvertures. Il n'est pas exposé à Internet. Un accès partagé avec un téléphone demanderait une étape de synchronisation ou d'hébergement distincte.

## Licence et dépôt

Le dépôt public source ne contient pas de fichier LICENSE et son README indique encore « À adapter selon votre choix ». La connexion GitHub disponible pour ce travail a uniquement le droit de lecture sur `NIX3S/Entreprises`. La modification est donc livrée comme patch et fichiers ajoutés, sans publication du code source d'origine ni poussée vers ce dépôt. Faites confirmer le droit de modifier et de distribuer ce code avant toute publication.

## Vérification

`node test-integration.js` exécute des appels locaux avec un faux serveur Apify : configuration de la clé, 49 SIREN distincts, répartition 5/4/1, sélections 1/4/10, plafond de coût, liaison des résultats au bon SIREN, interdiction de confirmer sans preuve et persistance. `node test-csv.js` contrôle que l'export CSV existant contient toujours les champs choisis et ajoute les nouvelles colonnes. Ces tests ne facturent rien. Ils ne remplacent pas un essai réel après installation du jeton.
