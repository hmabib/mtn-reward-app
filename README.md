# MTN Group — AI Reward Agent Suite

Application web interactive pour le pilotage des 6 agents IA Reward de MTN Group, construite à partir des classeurs Excel de templates (données synthétiques).

- **Production (Vercel)** : https://mtn-reward-app.vercel.app
- **Dépôt GitHub** : https://github.com/hmabib/mtn-reward-app

## Démarrage rapide

```bash
python3 -m http.server 8931
# puis ouvrir http://localhost:8931
```

Aucune étape de build : HTML/CSS/JS statique. `data.js` contient les données pré-chargées ; il est aussi possible de charger un classeur Excel directement dans le navigateur (glisser-déposer ou bouton « Charger un Excel »).

## Fonctionnalités

- **Exec Dashboard** : KPIs du portefeuille d'offres (36 cas, coût total, mix par raison, gouvernance).
- **Offer Decision Card** : fiche décisionnelle par cas + recommandation IA générée, export CSV et impression PDF.
- **Fiche Personne (360°)** : profil employé + offres + pay equity + rétention + merit, export CSV / PDF.
- **6 agents** : Salary Proposal, Benchmarking, Increase Planning, Pay Equity, Retention Risk, Reward Copilot (Q&A en langage naturel).
- **Filtres** : recherche libre, pays, job family sur chaque tableau.
- **Tris** : clic sur les en-têtes de colonnes (asc/desc),
- **Édition** : double-clic sur une cellule pour la modifier ; persistance locale (navigateur), réinitialisation depuis Configuration.
- **Exports CSV** : chaque tableau exporte les lignes filtrées/triées (séparateur `;`, compatible Excel).
- **Configuration** : compa-ratio cible, seuil pay equity, seuils de risque rétention, paramètres par pays (FX, inflation, budget, prime marché, poids risque IA).
- **Deep-linking** : `index.html#person`, `#decision`, `#copilot`…

## Données

Les données proviennent de deux classeurs (à la racine du dépôt parent) :

- `AI_Reward_Agent_Practice_Templates.xlsx` (12 onglets, 600 lignes)
- `MTN_Salary_Offer_Recap_AI_Reward (1).xlsx` (36 cas d'offre)

Toutes les données sont **synthétiques** (entraînement / évaluation) — aucune donnée réelle d'employé.

### Régénérer `data.js` après modification des Excel

```bash
python3 build_data.py
```

## Tests

```bash
node test_app.js   # nécessite Node.js ; vérifie rendu des vues, tri, exports, édition, copilot, ingestion Excel
```

## Structure

| Fichier | Rôle |
| --- | --- |
| `index.html` | Structure, navigation, logo MTN (SVG) |
| `styles.css` | Charte graphique MTN (jaune #FFCC00 / noir) |
| `app.js` | Moteur de l'application |
| `data.js` | Données générées depuis Excel (via `build_data.py`) |
| `build_data.py` | Convertisseur Excel → `data.js` |
| `assets/xlsx.full.min.js` | SheetJS (chargement Excel dans le navigateur, hors-ligne) |
| `test_app.js` | Suite de tests Node |

## Charte graphique

Jaune MTN `#FFCC00`, noir `#000000`, blanc. Badges sémantiques : vert (aligné/approuvé), orange (revue/attention), rouge (risque/flag).
