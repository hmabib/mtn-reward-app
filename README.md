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

### Docker

```bash
docker build -t mtn-reward-app .
docker run -p 8080:80 mtn-reward-app
# ou
docker compose up -d
# puis ouvrir http://localhost:8080
```

Le conteneur sert la partie statique ; le Copilot bascule alors automatiquement sur le moteur local (l'endpoint `/api/chat` est propre à Vercel).

## Fonctionnalités

- **Reward Decision Studio (prioritaire)** : nouveau cas interne/externe à partir de 4 données candidat (salaire, grade, job family, genre) et du contexte pays ; comparaison pairs, P25/P50/P75, proposition d'augmentation, pay gender equity, risque rétention/attraction, confiance, gouvernance et export CSV/PDF.
- **Analyse en masse** : import Excel/CSV jusqu'à 1 000 lignes, orchestration des cinq agents, dashboard pays/scénario/métier, export complet et file ne présentant par défaut que les exceptions aux Reward Partners.
- **Six scénarios Reward** : promotion, recrutement externe, contre-offre, ajustement marché, correction d'équité et merit increase.
- **Propositions réalistes** : plafonds standards configurables par scénario, respect du P75, aucune baisse de salaire, séparation entre proposition applicable et besoin théorique à phaser. Sans performance individuelle, le merit utilise le budget pays comme estimation neutre et ne réalise pas un rattrapage marché automatique.
- **Contrôle des saisies** : détection d'un salaire probablement mensuel, dans une mauvaise devise ou avec un ordre de grandeur incohérent ; la recommandation est alors suspendue pour validation humaine.
- **Orchestration multi-agent structurée** : chaque agent retourne statut, confiance, métriques et flags ; l'orchestrateur détecte les contradictions, documente l'arbitrage et classe le dossier en `auto_clear` ou `exception`.
- **Gouvernance des modèles** : régression pay equity contrôlée, chemin de calibration sur départs historiques, minimum de cohorte, PSI de dérive et comparaison descriptive des scores par genre.
- **Benchmarks enrichis** : comparaison exacte, benchmark pays et benchmark métier multi-pays, avec tous les montants en monnaie locale et en USD.
- **Bilingue FR/EN** : bascule instantanée de la navigation et des parcours prioritaires.
- **Copilot contextuel** : accès au cas courant, au batch, aux exceptions, aux cinq agents, aux benchmarks pays/métier et aux indicateurs de gouvernance.
- **Cohortes explicables** : recherche exacte pays + grade + job family, puis proxies contrôlés et signalés si les données sont insuffisantes ; le niveau de confiance baisse automatiquement.
- **Reporting exécutif amélioré** : 6 KPIs + sous-onglets *Vue d'ensemble* (mix par raison, priorité & gouvernance), *Analyses* (graphiques canvas : coût par pays, augmentation par raison, donut gouvernance, scatter risque×augmentation, exposition « sous le marché » par famille), *Export* (6 rapports CSV prêts / aperçus).
- **Agent conversationnel OpenAI** : `/api/chat` (function serverless Vercel) appelle OpenAI avec le contexte de données compact ; clé `OPENAI_API_KEY` lue côté serveur (env Vercel), jamais exposée au navigateur. Bascule automatique sur le moteur local si l'API est indisponible. **Paramétrage dans le Copilot** : modèle (gpt-4o-mini, gpt-4o, gpt-4.1…), température, tokens max, instructions système additionnelles, activation OpenAI on/off — persisté localement.
- **Moteur NLP local** : extraction d'entités (pays, job family, niveau, employé/cas, seuil %) et détection d'intention (`budget_compa`, `hiring_range`, `retention`, `equity`, `below_market`, `person`, `planning`) ; les entités reconnues sont affichées en *chips* au-dessus de la réponse. Fonctionne sans OpenAI, réponses déterministes fondées sur les données chargées.
- **Entités cliquables** : dans les tableaux, un ID employé ouvre la Fiche Personne et un ID de cas ouvre l'Offer Decision Card.
- **Offer Decision Card** : fiche décisionnelle par cas + recommandation IA générée, export CSV et impression PDF.
- **Fiche Personne (360°)** : profil employé + offres + pay equity + rétention + merit, export CSV / PDF.
- **6 agents** : Salary Proposal, Benchmarking, Increase Planning, Pay Equity, Retention Risk, Reward Copilot.
- **Filtres** : recherche libre, pays, job family sur chaque tableau.
- **Tris** : clic sur les en-têtes de colonnes (asc/desc).
- **Édition** : double-clic sur une cellule ; persistance locale, réinitialisation depuis Configuration.
- **Exports CSV** : chaque tableau exporte les lignes filtrées/triées (séparateur `;`, BOM, compatible Excel).
- **Configuration** : compa-ratio cible, seuil pay equity, seuils de risque rétention, paramètres par pays et plafonds standards par scénario.
- **Deep-linking** : `index.html#exec-analytics`, `#exec-export`, `#person`, `#copilot`…
- **Responsive** : parcours de décision, navigation, formulaires, cartes et tableaux adaptés aux écrans desktop, tablette et mobile.

Le prompt maître réutilisable et les mandats des cinq agents sont documentés dans [`AI_REWARD_AGENT_PROMPT.md`](AI_REWARD_AGENT_PROMPT.md).

## Données

Les données proviennent de deux classeurs (à la racine du dépôt parent) :

- `AI_Reward_Agent_Practice_Templates.xlsx` (12 onglets, 600 lignes)
- `MTN_Salary_Offer_Recap_AI_Reward (1).xlsx` (36 cas d'offre)

Toutes les données sont **synthétiques** (entraînement / évaluation) — aucune donnée réelle d'employé.

### Régénérer `data.js` après modification des Excel

```bash
python3 build_data.py
```

### Agent conversationnel (OpenAI)

1. Dans Vercel : **Project → Settings → Environment Variables** → ajouter `OPENAI_API_KEY`.
2. Redéployer. L'API `/api/chat` lit la clé côté serveur.
3. Dans le Copilot : bouton **Paramètres** pour choisir modèle / température / tokens / instructions / mode (OpenAI ou local).

Sans `OPENAI_API_KEY`, le Copilot bascule automatiquement sur le moteur local (réponses déterministes).

## Tests

```bash
node test_app.js   # inclut un audit de réalisme sur 360 simulations, invariance au genre, plafonds, P75, devises et fourchettes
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
