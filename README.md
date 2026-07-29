# Outils de recherche d'entreprises françaises

Deux outils web autonomes (un seul fichier `.html`, aucune installation, aucun backend) pour explorer les données publiques des entreprises françaises via l'[API Recherche d'Entreprises](https://recherche-entreprises.api.gouv.fr/) de l'État (données INSEE / INPI).

Tout tourne **dans le navigateur** : aucune donnée n'est envoyée à un serveur tiers, aucune clé API n'est nécessaire.

| Fichier | Description |
|---|---|
| [`registre-entreprises.html`](./registre-entreprises.html) | Recherche multicritères d'entreprises, listing des établissements, export CSV |
| [`reseau-dirigeants.html`](./reseau-dirigeants.html) | Carte des liens de gouvernance (dirigeants) entre entreprises |

---

## 🚀 Utilisation

Aucune installation, aucune dépendance :

1. Téléchargez le fichier `.html` souhaité (ou clonez le dépôt).
2. Ouvrez-le directement dans un navigateur (double-clic), ou hébergez-le sur **GitHub Pages**, un serveur statique, ou en local.
3. C'est tout — les deux outils interrogent l'API publique directement depuis votre navigateur.

> 💡 Pour héberger les deux pages sur GitHub Pages : activez Pages sur la branche `main` (dossier racine) dans les paramètres du dépôt, puis accédez à `https://votre-utilisateur.github.io/votre-depot/registre-entreprises.html`.

---

## 📇 `registre-entreprises.html` — Registre des Entreprises

Interface de recherche complète sur le fichier national des entreprises (base SIRENE), pensée pour la prospection et l'extraction de listes.

**Fonctionnalités :**
- Recherche multicritères organisée en onglets : général (mots-clés, localisation, NAF, catégorie…), financier (CA, résultat net, effectifs), dirigeants, qualifications (Bio, RGE, Qualiopi, ESS, égapro…)
- **Recherche de code NAF** par saisie libre (code ou mot-clé) avec suggestions, sur la base de la nomenclature **NAF 2025** complète (747 sous-classes)
- Sélection multiple pour région, catégorie d'entreprise, tranche d'effectif salarié et section d'activité, avec libellés lisibles (pas seulement des codes)
- Résultats paginés, fiche JSON brute dépliable par entreprise
- **Récupération des établissements** d'une entreprise (siège + succursales), avec repli automatique département par département pour contourner la limite technique de 100 résultats par requête de l'API, et filtre « tous / ouverts uniquement »
- **Export CSV** configurable : choix des colonnes (identité, adresse, financier, qualifications, dirigeants), nombre de dirigeants à inclure, option d'export du JSON brut

---

## 🕸️ `reseau-dirigeants.html` — Réseau de Gouvernance

Carte interactive des chaînes de dirigeants entre entreprises françaises : qui dirige qui, et ce que ces dirigeants dirigent par ailleurs.

**Fonctionnalités :**
- Une ou plusieurs entreprises de départ, exploration configurable vers le haut (qui contrôle) et vers le bas (ce qui est contrôlé), avec limite de nœuds de sécurité
- Exclusion configurable de certains rôles (commissaires aux comptes, experts-comptables, trésoriers…) hors de la carte de contrôle
- Case à cocher pour inclure les **dirigeants personnes physiques** comme nœuds à part entière : retrouve toutes les autres sociétés dirigées par la même personne (correspondance stricte nom + prénoms)
- Filtre par **code NAF** pour ne poursuivre l'exploration qu'à partir de sociétés d'un secteur donné (ex. télécommunications)
- Carte SVG interactive (glisser-déposer, zoom), mise en évidence du voisinage direct d'un nœud sélectionné, disposition par colonnes de profondeur avec réduction des croisements
- Onglet **« Gestionnaires communs »** : retrouve toutes les sociétés partageant le même commissaire aux comptes, expert-comptable, etc. (correspondance exacte par SIREN pour les personnes morales, par nom+prénoms pour les personnes physiques)
- Export CSV des listes de sociétés retrouvées

### ⚠️ Ce que cet outil montre — et ne montre pas

Cette carte représente des liens de **représentation légale** (dirigeants) déclarés au Registre National des Entreprises — **pas** de la détention capitalistique. Aucun pourcentage d'actionnariat n'y figure.

Les véritables données d'actionnariat (liens capitalistiques, bénéficiaires effectifs) existent bien au niveau de l'État (DGFIP, INPI), mais leur accès via API est **réservé aux administrations et collectivités habilitées** — ce n'est pas une donnée ouverte au public. C'est la raison pour laquelle des services comme Pappers ou Societe.com sont payants : ils ont négocié cet accès ou reconstituent l'information à partir des actes déposés.

---

## 🔧 Détails techniques

- **Aucune dépendance externe**, aucun build : HTML + CSS + JavaScript vanilla dans un seul fichier par outil
- Polices via Google Fonts (Fraunces, IBM Plex Mono, Inter)
- Toutes les requêtes réseau sont faites côté client vers `recherche-entreprises.api.gouv.fr`
- Débit volontairement limité (~5 requêtes/seconde) avec gestion des réponses `429 Too Many Requests`, pour respecter les limites raisonnables de l'API publique
- Export CSV généré entièrement côté client (`Blob` + `URL.createObjectURL`), avec BOM UTF-8 pour une bonne lecture des accents dans Excel

## ⚠️ Limites connues

- La recherche par personne physique (nom + prénoms) n'a **aucun identifiant unique** disponible publiquement : des homonymes stricts restent possibles.
- La détection des sociétés dirigées par une entité donnée repose en partie sur la recherche textuelle de l'API (pas de filtre structuré dédié pour les dirigeants "personne morale") : des cas limites peuvent échapper à la détection si la dénomination déclarée diffère beaucoup d'une source à l'autre.
- La liste des établissements d'une entreprise peut rester incomplète dans de très rares cas (un département contenant à lui seul plus de 100 établissements pour une même enseigne).

## 📄 Licence

À adapter selon votre choix (MIT suggéré). Les données interrogées restent soumises aux conditions d'utilisation de l'[API Recherche d'Entreprises](https://recherche-entreprises.api.gouv.fr/) (Etalab / Licence Ouverte).
