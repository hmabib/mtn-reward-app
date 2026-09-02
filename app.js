/* ==================================================================
   MTN Group — AI Reward Agent Suite
   Données : window.MTN_DATA (généré par build_data.py ou upload Excel)
   Fonctions : tri, filtres, édition inline, exports CSV / impression,
               fiches par cas et par personne.
   ================================================================== */
"use strict";

/* ---------------- État global ---------------- */
let DATA = window.MTN_DATA || { templates: {}, offer: {} };

const state = {
  tab: "advisor",
  locale: (() => { try { return localStorage.getItem("mtnRewardLocale") || "fr"; } catch { return "fr"; } })(),
  reportTab: "overview", // overview | analytics | export
  caseId: null,
  empId: null,
  decisionDraft: { country: "South Africa", candidateType: "Internal", scenario: "Merit Increase", salary: "", grade: "Manager", family: "Technology", gender: "Female" },
  decisionResult: null,
  batch: { source: null, inputs: [], results: [], showAll: false },
  filters: {},          // tabId -> {search, country, family}
  sort: {},             // tabId -> {key, dir: 1|-1}
  copilotAnswer: null,
  chat: [],             // fil de conversation : {role:"user"|"assistant", html, text}
  agent: null,          // initialisé après DEFAULT_AGENT
};

/* ---------------- Configuration (éléments configurables) ---------------- */
const CONFIG_KEY = "mtnRewardConfig";
const EDITS_KEY = "mtnRewardEdits";

const DEFAULT_CONFIG = {
  targetCompa: 0.90,
  equityGap: 0.05,
  retentionHigh: 70,
  retentionMedium: 40,
  minCohort: 5,
  driftWarn: 0.10,
  driftHigh: 0.25,
  scenarioCaps: {
    "Promotion": 0.20,
    "External Recruitment": 0.30,
    "Counter-offer": 0.25,
    "Market Adjustment": 0.15,
    "Equity Correction": 0.15,
  },
  countries: {},
};

function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return structuredClone(DEFAULT_CONFIG);
    const saved = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_CONFIG), ...saved,
      scenarioCaps: { ...DEFAULT_CONFIG.scenarioCaps, ...(saved.scenarioCaps || {}) },
      countries: { ...(saved.countries || {}) },
    };
  } catch { return structuredClone(DEFAULT_CONFIG); }
}
let CONFIG = loadConfig();
function saveConfig() { localStorage.setItem(CONFIG_KEY, JSON.stringify(CONFIG)); }

const L = (fr, en) => state.locale === "en" ? en : fr;
const REWARD_SCENARIOS = [
  { id: "Promotion", fr: "Promotion", en: "Promotion", type: "Internal" },
  { id: "External Recruitment", fr: "Recrutement externe", en: "External recruitment", type: "External" },
  { id: "Counter-offer", fr: "Contre-offre", en: "Counter-offer", type: "Internal" },
  { id: "Market Adjustment", fr: "Ajustement marché", en: "Market adjustment", type: "Internal" },
  { id: "Equity Correction", fr: "Correction d’équité", en: "Equity correction", type: "Internal" },
  { id: "Merit Increase", fr: "Merit increase", en: "Merit increase", type: "Internal" },
];
const scenarioLabel = (id) => {
  const s = REWARD_SCENARIOS.find((x) => x.id === id);
  return s ? (state.locale === "en" ? s.en : s.fr) : id;
};
function scenarioIncreaseCap(scenario, country) {
  if (scenario === "Merit Increase") return clamp(country.budget, 0, 0.25);
  return clamp(num(CONFIG.scenarioCaps[scenario]) ?? 0.20, 0, 1);
}
const EN_LABELS = {
  "Pays": "Country", "Cas": "Case", "Employé": "Employee", "Nom": "Name", "Famille": "Job family", "Rôle": "Role", "Niveau": "Level", "Niveau proposé": "Proposed level",
  "Raison": "Reason", "Salaire actuel": "Current salary", "Salaire proposé": "Proposed salary", "Augm. %": "Increase %", "Coût": "Cost", "Équité": "Equity", "Marché": "Market",
  "Rétention": "Retention", "Gouvernance": "Governance", "Statut": "Status", "Salaire interne moy.": "Average internal salary", "Écart vs P50": "Gap vs P50", "Position": "Position",
  "Action recommandée": "Recommended action", "Confiance": "Confidence", "Perf.": "Performance", "IA %": "AI %", "Override mgr %": "Manager override %", "Finale %": "Final %",
  "Utilisation budget": "Budget use", "Segment": "Segment", "Genre": "Gender", "Salaire": "Salary", "Médiane pairs": "Peer median", "Écart pairs": "Peer gap", "Ajust. %": "Adjustment %",
  "Ajust. USD": "Adjustment USD", "Sévérité": "Severity", "Score risque": "Risk score", "Comp. critiques": "Critical skills", "Demande ext.": "External demand", "Catégorie": "Category",
  "Action salariale": "Pay action", "Budget rétention": "Retention budget", "Revue": "Review", "Embauche": "Hire date", "Salaire LCY": "Salary LCY", "Salaire USD": "Salary USD",
};
const uiLabel = (label) => state.locale === "en" ? (EN_LABELS[label] || label) : label;

/* ---------------- Paramétrage de l'agent conversationnel ---------------- */
const AGENT_KEY = "mtnRewardAgent";
const DEFAULT_AGENT = {
  model: "gpt-4o-mini",     // modèle OpenAI utilisé par l'agent
  temperature: 0.2,         // 0 = déterministe, 2 = créatif
  maxTokens: 900,           // taille max de réponse
  useAI: true,              // si OpenAI indisponible -> fallback local automatique
  systemAppend: "",         // instructions additionnelles au prompt système
};
function loadAgentSettings() {
  try {
    const raw = localStorage.getItem(AGENT_KEY);
    if (!raw) return structuredClone(DEFAULT_AGENT);
    return { ...structuredClone(DEFAULT_AGENT), ...JSON.parse(raw) };
  } catch { return structuredClone(DEFAULT_AGENT); }
}
function saveAgentSettings() { localStorage.setItem(AGENT_KEY, JSON.stringify(state.agent)); }
state.agent = loadAgentSettings();

/* Contexte de données compact envoyé à l'agent (synthétique) */
function buildAgentContext() {
  const pack = (name, limit = 60) => {
    const objs = rows(name);
    return { rowcount: objs.length, sample: objs.slice(0, limit) };
  };
  const active = state.decisionResult;
  const activeDecision = active ? {
    input: active.input, currency: active.country.currency, fx: active.country.fx,
    current_salary_lcy: active.input.salary, current_salary_usd: active.salaryUSD,
    proposed_salary_lcy: active.proposedLCY, proposed_salary_usd: active.targetUSD, increase_pct: active.increase,
    policy: { scenario_cap_pct: active.policyCap, theoretical_need_usd: active.idealTargetUSD, residual_gap_usd: active.residualGapUSD, cap_applied: active.capApplied, rationale: active.rationaleCode },
    market: { p25_usd: active.p25, p50_usd: active.p50, p75_usd: active.p75, compa: active.marketCompa },
    peers: { count: active.peer.rows.length, scope: active.peer.label, median_usd: active.peerMedian, gap_pct: active.peerGap },
    country_benchmark: active.comparisons.country, job_benchmark: active.comparisons.job,
    risk: { score: active.riskScore, category: active.riskCategory }, equity: { individual_gap: active.candidateEquityGap, gender_gap: active.genderRoleGap, controlled_gender_gap: active.modelAnalytics.payEquity.controlledGap },
    agents: active.agents, orchestration: active.orchestration, governance: active.governance, confidence: active.confidence,
  } : null;
  const batch = state.batch.results.length ? {
    source: state.batch.source, total: state.batch.results.length,
    exceptions: state.batch.results.filter((x) => x.exception).length,
    sample_exceptions: state.batch.results.filter((x) => x.exception).slice(0, 80).map(batchFlat),
  } : null;
  return JSON.stringify({
    note: "Données synthétiques MTN Reward (entraînement).",
    response_language: state.locale === "en" ? "English" : "French",
    config: { targetCompa: CONFIG.targetCompa, equityGap: CONFIG.equityGap, retentionHigh: CONFIG.retentionHigh, retentionMedium: CONFIG.retentionMedium, minCohort: CONFIG.minCohort, scenarioCaps: CONFIG.scenarioCaps },
    active_decision: activeDecision,
    batch_analysis: batch,
    model_governance: modelAnalytics(),
    country_config: pack("01_Country_Config", 20),
    offer_recap: pack("Offer Recap Master", 40),
    salary_proposals: pack("03_Salary_Proposal_Agent", 40),
    benchmarking: pack("04_Salary_Benchmarking_Agent", 54),
    increase_planning: pack("05_Salary_Increase_Planning", 40),
    pay_equity: pack("06_Pay_Equity_Agent", 40),
    retention_risk: pack("07_Retention_Risk_Agent", 40),
  });
}

/* Historique envoye au modele : les tours precedents, en texte brut. */
function chatHistory(maxTurns = 10) {
  return state.chat.slice(-maxTurns * 2).map((m) => ({ role: m.role, content: m.text }));
}

async function callOpenAI(message) {
  const r = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message,
      history: chatHistory(),
      context: buildAgentContext(),
      settings: {
        model: state.agent.model,
        temperature: state.agent.temperature,
        maxTokens: state.agent.maxTokens,
        systemAppend: state.agent.systemAppend,
      },
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

/* ---------------- Éditions inline (persistées) ---------------- */
let EDITS = {};
try { EDITS = JSON.parse(localStorage.getItem(EDITS_KEY) || "{}"); } catch { EDITS = {}; }
function saveEdits() { localStorage.setItem(EDITS_KEY, JSON.stringify(EDITS)); }
function getEdit(sheetName, rowKey, field) {
  return EDITS[sheetName] && EDITS[sheetName][rowKey] && field in EDITS[sheetName][rowKey]
    ? EDITS[sheetName][rowKey][field] : undefined;
}
function setEdit(sheetName, rowKey, field, value) {
  EDITS[sheetName] = EDITS[sheetName] || {};
  EDITS[sheetName][rowKey] = EDITS[sheetName][rowKey] || {};
  if (value === null || value === "") delete EDITS[sheetName][rowKey][field];
  else EDITS[sheetName][rowKey][field] = value;
  saveEdits();
  MODEL_ANALYTICS_CACHE = null;
}
function countEdits() {
  let n = 0;
  Object.values(EDITS).forEach((rows) => Object.values(rows).forEach((fields) => { n += Object.keys(fields).length; }));
  return n;
}

/* ---------------- Helpers données ---------------- */
const SHEET = (name) => DATA.templates[name] || DATA.offer[name] || null;

function rowsAsObjects(sheet, sheetName) {
  if (!sheet || !sheet.rows) return [];
  const name = sheetName || sheet.__name || sheet.title;
  return sheet.rows.map((r) => {
    const o = {};
    sheet.headers.forEach((h, i) => { o[h] = r[i] ?? null; });
    // applique les éditions persistées
    const rowKey = o["Case ID"] || o["Employee ID"] || o["Emp ID"] || o["Benchmark ID"] || o["Cycle ID"] || o["Equity Review ID"] || o["Risk ID"] || o["Prompt ID"] || o["Market Code"] || null;
    if (rowKey && EDITS[name] && EDITS[name][rowKey]) {
      Object.entries(EDITS[name][rowKey]).forEach(([f, v]) => { if (f in o) o[f] = v; });
    }
    return o;
  });
}

const num = (v) => (typeof v === "number" && !isNaN(v) ? v : null);
const isErr = (v) => typeof v === "string" && v.startsWith("#");

// Helper : objets d'un onglet par son nom (éditions appliquées)
const rows = (name) => rowsAsObjects(SHEET(name), name);

/* Baseline immuable de la session : utilisé pour détecter la dérive après
   chargement d'un nouveau fichier. Aucune donnée individuelle n'est persistée. */
const MODEL_BASELINE = {
  salary: rows("02_Employee_Master").map((o) => num(o["Current Salary USD"])).filter((v) => v != null),
  risk: rows("07_Retention_Risk_Agent").map((o) => num(o["Retention Risk Score"])).filter((v) => v != null),
};

function solveLinearSystem(A, b) {
  const n = A.length;
  const m = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-10) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    const d = m[col][col];
    for (let j = col; j <= n; j++) m[col][j] /= d;
    for (let r = 0; r < n; r++) if (r !== col) {
      const f = m[r][col];
      for (let j = col; j <= n; j++) m[r][j] -= f * m[col][j];
    }
  }
  return m.map((row) => row[n]);
}

function invertMatrix(A) {
  const n = A.length;
  const inv = [];
  for (let col = 0; col < n; col++) {
    const e = new Array(n).fill(0); e[col] = 1;
    const x = solveLinearSystem(A.map((r) => r.slice()), e);
    if (!x) return null;
    inv.push(x);
  }
  return inv[0].map((_, i) => inv.map((col) => col[i]));
}

function computePayEquityRegression() {
  const data = rows("02_Employee_Master").filter((o) => num(o["Current Salary USD"]) > 0 && o.Gender);
  const categories = (field) => uniq(data.map((o) => o[field])).slice(1);
  const grades = categories("Grade/Level"), families = categories("Job Family"), countries = categories("Country");
  const perfMap = { "Partially Meets": 0, "Meets": 1, "Exceeds": 2, "Outstanding": 3 };
  const names = ["Intercept", "Female", "Tenure", "Performance", ...grades.map((v) => `Grade:${v}`), ...families.map((v) => `Family:${v}`), ...countries.map((v) => `Country:${v}`)];
  const X = data.map((o) => {
    const hire = o["Hire Date"] ? new Date(o["Hire Date"]) : null;
    const tenure = hire && !isNaN(hire) ? Math.max(0, (Date.now() - hire.getTime()) / 31557600000) : 0;
    return [1, String(o.Gender).toLowerCase() === "female" ? 1 : 0, tenure, perfMap[o["Performance Rating"]] ?? 1,
      ...grades.map((v) => o["Grade/Level"] === v ? 1 : 0), ...families.map((v) => o["Job Family"] === v ? 1 : 0), ...countries.map((v) => o.Country === v ? 1 : 0)];
  });
  const y = data.map((o) => Math.log(o["Current Salary USD"]));
  const p = names.length, n = X.length;
  const xtx = Array.from({ length: p }, () => new Array(p).fill(0));
  const xty = new Array(p).fill(0);
  for (let i = 0; i < n; i++) for (let a = 0; a < p; a++) {
    xty[a] += X[i][a] * y[i];
    for (let b = 0; b < p; b++) xtx[a][b] += X[i][a] * X[i][b];
  }
  for (let i = 1; i < p; i++) xtx[i][i] += 1e-6;
  const beta = solveLinearSystem(xtx.map((r) => r.slice()), xty);
  if (!beta) return { status: "unavailable", reason: "Matrice non inversible", n };
  const fitted = X.map((row) => row.reduce((s, v, j) => s + v * beta[j], 0));
  const meanY = avg(y), sse = y.reduce((s, v, i) => s + (v - fitted[i]) ** 2, 0), sst = y.reduce((s, v) => s + (v - meanY) ** 2, 0);
  const inv = invertMatrix(xtx);
  const mse = sse / Math.max(1, n - p);
  const se = inv ? Math.sqrt(Math.max(0, inv[1][1] * mse)) : null;
  const gap = Math.exp(beta[1]) - 1;
  const female = data.filter((o) => String(o.Gender).toLowerCase() === "female");
  const male = data.filter((o) => String(o.Gender).toLowerCase() === "male");
  const rawGap = median(female.map((o) => o["Current Salary USD"])) / median(male.map((o) => o["Current Salary USD"])) - 1;
  const enough = female.length >= CONFIG.minCohort && male.length >= CONFIG.minCohort && n >= 50;
  return {
    status: enough ? "validated_sample" : "insufficient_sample", n, predictors: p - 1,
    femaleN: female.length, maleN: male.length, rawGap, controlledGap: gap,
    ciLow: se == null ? null : Math.exp(beta[1] - 1.96 * se) - 1,
    ciHigh: se == null ? null : Math.exp(beta[1] + 1.96 * se) - 1,
    r2: sst ? 1 - sse / sst : null,
    controls: ["grade", "job family", "country", "tenure", "performance"],
  };
}

function computeRetentionCalibration() {
  const data = rows("07_Retention_Risk_Agent");
  const labelCandidates = ["Left Within 12M", "Exit Within 12M", "Historical Exit", "Exit Outcome", "Leaver"];
  const label = labelCandidates.find((k) => data.some((o) => o[k] != null));
  if (!label) return { status: "not_calibrated", n: data.length, reason: "Variable de départ historique absente", requiredField: "Left Within 12M (0/1)" };
  const parsed = data.map((o) => {
    const raw = o[label];
    const outcome = raw === 1 || raw === true || /^(1|yes|true|left|leaver)$/i.test(String(raw)) ? 1 : 0;
    return { outcome, score: clamp((num(o["Retention Risk Score"]) || 0) / 100, 0.001, 0.999) };
  });
  const positives = parsed.filter((o) => o.outcome === 1).length;
  if (parsed.length < 30 || positives < CONFIG.minCohort || parsed.length - positives < CONFIG.minCohort) return { status: "insufficient_sample", n: parsed.length, positives, label };
  const brier = avg(parsed.map((o) => (o.score - o.outcome) ** 2));
  const buckets = [0, 0.2, 0.4, 0.6, 0.8].map((lo) => {
    const a = parsed.filter((o) => o.score >= lo && o.score < lo + 0.2);
    return { band: `${Math.round(lo * 100)}–${Math.round((lo + 0.2) * 100)}`, n: a.length, predicted: avg(a.map((o) => o.score)), observed: avg(a.map((o) => o.outcome)) };
  });
  return { status: "calibrated", n: parsed.length, positives, label, brier, buckets };
}

function psi(reference, current) {
  if (reference.length < 10 || current.length < 10) return null;
  const sorted = reference.slice().sort((a, b) => a - b);
  const cuts = Array.from({ length: 9 }, (_, i) => sorted[Math.floor(sorted.length * (i + 1) / 10)]);
  const band = (v) => cuts.findIndex((c) => v <= c) < 0 ? cuts.length : cuts.findIndex((c) => v <= c);
  let out = 0;
  for (let i = 0; i <= cuts.length; i++) {
    const a = Math.max(reference.filter((v) => band(v) === i).length / reference.length, 0.0001);
    const b = Math.max(current.filter((v) => band(v) === i).length / current.length, 0.0001);
    out += (b - a) * Math.log(b / a);
  }
  return out;
}

function computeModelMonitoring() {
  const employees = rows("02_Employee_Master");
  const retention = rows("07_Retention_Risk_Agent");
  const salaryNow = employees.map((o) => num(o["Current Salary USD"])).filter((v) => v != null);
  const riskNow = retention.map((o) => num(o["Retention Risk Score"])).filter((v) => v != null);
  const salaryPsi = psi(MODEL_BASELINE.salary, salaryNow), riskPsi = psi(MODEL_BASELINE.risk, riskNow);
  const groupCounts = {};
  employees.forEach((o) => { const k = `${o.Country}|${o["Grade/Level"]}|${o["Job Family"]}`; groupCounts[k] = (groupCounts[k] || 0) + 1; });
  const covered = employees.filter((o) => groupCounts[`${o.Country}|${o["Grade/Level"]}|${o["Job Family"]}`] >= CONFIG.minCohort).length;
  const empGender = Object.fromEntries(employees.map((o) => [o["Employee ID"], o.Gender]));
  const byGender = {};
  retention.forEach((o) => { const g = empGender[o["Employee ID"]] || "Unknown"; byGender[g] = byGender[g] || []; if (num(o["Retention Risk Score"]) != null) byGender[g].push(o["Retention Risk Score"]); });
  const genderRisk = Object.fromEntries(Object.entries(byGender).map(([g, a]) => [g, { n: a.length, average: avg(a) }]));
  const driftStatus = (v) => v == null ? "unavailable" : v >= CONFIG.driftHigh ? "high" : v >= CONFIG.driftWarn ? "watch" : "stable";
  return {
    salaryPsi, riskPsi, salaryDrift: driftStatus(salaryPsi), riskDrift: driftStatus(riskPsi),
    cohortCoverage: employees.length ? covered / employees.length : null, covered, total: employees.length,
    genderRisk, payEquity: computePayEquityRegression(), retentionCalibration: computeRetentionCalibration(),
  };
}
let MODEL_ANALYTICS_CACHE = null;
function modelAnalytics() {
  if (!MODEL_ANALYTICS_CACHE) MODEL_ANALYTICS_CACHE = computeModelMonitoring();
  return MODEL_ANALYTICS_CACHE;
}

/* ---------------- Helpers format ---------------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtUSD = (v) => num(v) == null ? "—" : "$" + Math.round(v).toLocaleString("en-US");
const fmtNum = (v) => num(v) == null ? "—" : Math.round(v).toLocaleString("en-US");
const fmtPct = (v, d = 1) => num(v) == null ? "—" : (v * 100).toFixed(d) + "%";
const fmtRatio = (v) => num(v) == null ? "—" : v.toFixed(2);
const fmtDate = (v) => !v ? "—" : String(v).slice(0, 10);
const clean = (v) => (v == null || isErr(v) || v === "" ? "—" : v);
const fmtMoney = (v, currency = "USD") => {
  if (num(v) == null) return "—";
  try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(v); }
  catch { return `${Math.round(v).toLocaleString("fr-FR")} ${currency}`; }
};
const fmtDual = (usd, country) => num(usd) == null ? "—" : `${fmtMoney(usd * country.fx, country.currency)} · ${fmtUSD(usd)}`;

const median = (values) => {
  const a = values.map(num).filter((v) => v != null).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const avg = (values) => {
  const a = values.map(num).filter((v) => v != null);
  return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
};

/* ---------------- Moteur de décision cas par cas ----------------
   Calcul déterministe : il n'invente aucune donnée et relâche le cohortage
   de façon explicite quand un segment exact est trop petit. */
function bestCohort(objects, input, fields, minSize = 1) {
  const scopes = [
    { keys: ["country", "family", "grade"], label: "même pays, grade et job family", confidence: 1 },
    { keys: ["country", "grade"], label: "même pays et grade (proxy job family)", confidence: 0.78 },
    { keys: ["country", "family"], label: "même pays et job family (proxy grade)", confidence: 0.68 },
    { keys: ["country"], label: "même pays (proxy élargi)", confidence: 0.5 },
  ];
  let bestThin = null;
  for (const scope of scopes) {
    const found = objects.filter((o) => scope.keys.every((k) => String(o[fields[k]] || "").toLowerCase() === String(input[k] || "").toLowerCase()));
    if (found.length >= minSize) return { rows: found, ...scope, insufficient: false, minSize };
    if (found.length && (!bestThin || found.length > bestThin.rows.length)) bestThin = { rows: found, ...scope };
  }
  if (bestThin) return { ...bestThin, label: `${bestThin.label} — cohorte insuffisante`, confidence: bestThin.confidence * 0.5, insufficient: true, minSize };
  return { rows: [], keys: [], label: "aucune donnée comparable", confidence: 0 };
}

function extendedBenchmarks(input) {
  const employees = rows("02_Employee_Master");
  const market = rows("04_Salary_Benchmarking_Agent");
  const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
  const countryPeers = employees.filter((o) => same(o.Country, input.country) && same(o["Grade/Level"], input.grade));
  const countryMarket = market.filter((o) => same(o.Country, input.country) && same(o["Role/Level"], input.grade));
  const jobPeers = employees.filter((o) => same(o["Job Family"], input.family) && same(o["Grade/Level"], input.grade));
  const jobMarket = market.filter((o) => same(o["Job Family"], input.family) && same(o["Role/Level"], input.grade));
  const pack = (items, salaryField, p50Field = null) => ({
    count: items.length,
    salaryMedian: median(items.map((o) => o[salaryField])),
    marketMedian: p50Field ? median(items.map((o) => o[p50Field])) : null,
  });
  return {
    country: {
      ...pack(countryPeers, "Current Salary USD"),
      marketCount: countryMarket.length,
      marketMedian: median(countryMarket.map((o) => o["Market P50 USD"])),
      label: `${input.country} · ${input.grade}`,
    },
    job: {
      ...pack(jobPeers, "Current Salary USD"),
      marketCount: jobMarket.length,
      marketMedian: median(jobMarket.map((o) => o["Market P50 USD"])),
      label: `${input.family} · ${input.grade} · multi-pays`,
    },
  };
}

function countryAssumptions(country) {
  const base = rows("01_Country_Config").find((c) => c.Country === country) || {};
  const code = base["Market Code"];
  const ov = CONFIG.countries[code] || {};
  return {
    code, currency: base.Currency || "USD",
    fx: num(ov.fx) || num(base["FX to USD"]) || 1,
    inflation: num(ov.inflation) ?? num(base["Synthetic Inflation"]) ?? 0,
    budget: num(ov.budget) ?? num(base["Salary Increase Budget"]) ?? 0,
    premium: num(ov.premium) ?? num(base["Market Premium"]) ?? 0,
    riskWeight: num(ov.riskWeight) ?? num(base["AI Risk Weight"]) ?? 0.5,
  };
}

function analyzeRewardCase(raw) {
  const scenario = REWARD_SCENARIOS.some((s) => s.id === raw.scenario) ? raw.scenario : "Merit Increase";
  const scenarioDef = REWARD_SCENARIOS.find((s) => s.id === scenario);
  const input = { ...raw, scenario, candidateType: scenarioDef?.type || raw.candidateType || "Internal", salary: Number(raw.salary) };
  const knownCountries = rows("01_Country_Config").map((x) => x.Country);
  const knownGrades = new Set([...rows("02_Employee_Master").map((x) => x["Grade/Level"]), ...rows("04_Salary_Benchmarking_Agent").map((x) => x["Role/Level"])]);
  const knownFamilies = new Set([...rows("02_Employee_Master").map((x) => x["Job Family"]), ...rows("04_Salary_Benchmarking_Agent").map((x) => x["Job Family"])]);
  if (!knownCountries.includes(input.country)) throw new Error(L("Pays / OpCo inconnu dans la configuration.", "Unknown country / OpCo in configuration."));
  if (!knownGrades.has(input.grade)) throw new Error(L("Grade inconnu dans les données Reward.", "Unknown grade in Reward data."));
  if (!knownFamilies.has(input.family)) throw new Error(L("Job family inconnue dans les données Reward.", "Unknown job family in Reward data."));
  const c = countryAssumptions(input.country);
  if (!(input.salary > 0)) throw new Error(L("Saisissez un salaire actuel supérieur à zéro.", "Enter a current salary greater than zero."));
  const salaryUSD = input.salary / c.fx;

  const peer = bestCohort(rows("02_Employee_Master"), input, {
    country: "Country", family: "Job Family", grade: "Grade/Level",
  }, CONFIG.minCohort);
  const bench = bestCohort(rows("04_Salary_Benchmarking_Agent"), input, {
    country: "Country", family: "Job Family", grade: "Role/Level",
  });
  const retention = bestCohort(rows("07_Retention_Risk_Agent"), input, {
    country: "Country", family: "Job Family", grade: "Level",
  }, CONFIG.minCohort);
  const comparisons = extendedBenchmarks(input);

  const salaries = peer.rows.map((o) => o["Current Salary USD"]);
  const peerMedian = median(salaries);
  const peerMin = salaries.length ? Math.min(...salaries) : null;
  const peerMax = salaries.length ? Math.max(...salaries) : null;
  const sameGender = peer.rows.filter((o) => String(o.Gender).toLowerCase() === String(input.gender).toLowerCase());
  const otherGender = peer.rows.filter((o) => String(o.Gender).toLowerCase() !== String(input.gender).toLowerCase());
  const genderMedian = median(sameGender.map((o) => o["Current Salary USD"]));
  const otherGenderMedian = median(otherGender.map((o) => o["Current Salary USD"]));

  const p25 = median(bench.rows.map((o) => o["Market P25 USD"]));
  const p50 = median(bench.rows.map((o) => o["Market P50 USD"]));
  const p75 = median(bench.rows.map((o) => o["Market P75 USD"]));
  const scarcity = avg(bench.rows.map((o) => o["Scarcity Premium"])) ?? c.premium;
  const benchConfidence = avg(bench.rows.map((o) => o["Confidence Score"])) ?? 0;

  const marketCompa = p50 ? salaryUSD / p50 : null;
  const salaryReference = p50 || peerMedian;
  const salaryReferenceRatio = salaryReference ? salaryUSD / salaryReference : null;
  const salaryInputFlag = salaryReferenceRatio != null && (salaryReferenceRatio < 0.30 || salaryReferenceRatio > 3);
  const peerGap = peerMedian ? salaryUSD / peerMedian - 1 : null;
  const genderRoleGap = genderMedian && otherGenderMedian ? genderMedian / otherGenderMedian - 1 : null;
  const candidateEquityGap = peerMedian ? salaryUSD / peerMedian - 1 : null;
  const equityFlag = candidateEquityGap != null && candidateEquityGap < -CONFIG.equityGap;
  const roleGenderFlag = genderRoleGap != null && peer.keys.length === 3 && !peer.insufficient && Math.abs(genderRoleGap) > CONFIG.equityGap;
  const equityAdjustment = equityFlag ? Math.max(0, peerMedian - salaryUSD) : 0;

  const cohortRisk = median(retention.rows.map((o) => o["Retention Risk Score"]));
  const externalDemand = avg(retention.rows.map((o) => o["External Demand Index"])) ?? 0.5;
  const criticalSkills = avg(retention.rows.map((o) => o["Critical Skills Score"])) ?? 0.5;
  const salaryPressure = p50 ? clamp(1 - salaryUSD / p50, 0, 1) : (peerMedian ? clamp(1 - salaryUSD / peerMedian, 0, 1) : 0);
  const predictorRisk = clamp(
    salaryPressure * 45 + externalDemand * 25 + criticalSkills * 15 + scarcity * 100 * 0.1 + c.riskWeight * 5,
    0, 100,
  );
  const riskScore = Math.round(clamp(cohortRisk == null ? predictorRisk : cohortRisk * 0.55 + predictorRisk * 0.45, 0, 100));
  const riskCategory = catOf(riskScore);

  const marketAnchor = p50 || peerMedian || salaryUSD;
  const peerAnchor = peerMedian || marketAnchor;
  let idealTargetUSD;
  let rationaleCode;
  switch (scenario) {
    case "External Recruitment": {
      const attractionUplift = clamp(Math.max(0.05, c.inflation + scarcity * 0.25), 0.05, 0.15);
      const attractionFloor = salaryUSD * (1 + attractionUplift);
      idealTargetUSD = Math.max(salaryUSD, p25 || 0, marketAnchor, attractionFloor);
      rationaleCode = "market_attraction";
      break;
    }
    case "Promotion": {
      const promotionFloor = salaryUSD * (1 + Math.max(c.budget, 0.08));
      idealTargetUSD = Math.max(promotionFloor, p25 || 0, marketAnchor * CONFIG.targetCompa, peerAnchor);
      rationaleCode = "promotion_market_entry";
      break;
    }
    case "Counter-offer":
      idealTargetUSD = Math.max(salaryUSD * (1 + Math.max(c.budget, 0.08)), marketAnchor, peerAnchor);
      rationaleCode = "retention_market_alignment";
      break;
    case "Market Adjustment":
      idealTargetUSD = Math.max(salaryUSD, marketAnchor * CONFIG.targetCompa);
      rationaleCode = "market_gap_closure";
      break;
    case "Equity Correction":
      idealTargetUSD = Math.max(salaryUSD, peerAnchor);
      rationaleCode = "peer_equity_alignment";
      break;
    case "Merit Increase":
    default: {
      // Sans performance individuelle en entrée, le budget pays est l'estimation
      // neutre. Les écarts marché/équité sont signalés mais traités dans leurs
      // scénarios dédiés, afin d'éviter un rattrapage massif déguisé en merit.
      idealTargetUSD = salaryUSD * (1 + Math.max(0, c.budget));
      rationaleCode = "country_budget_neutral_merit";
      break;
    }
  }
  if (["Counter-offer", "External Recruitment"].includes(scenario)) {
    if (riskCategory === "High") idealTargetUSD *= 1.03;
    else if (riskCategory === "Medium") idealTargetUSD *= 1.015;
  }

  const policyCap = scenarioIncreaseCap(scenario, c);
  const policyCeilingUSD = salaryUSD * (1 + policyCap);
  // Si le salaire est déjà au-dessus du P75, aucune nouvelle hausse de base
  // n'est proposée sans exception explicite. Une rémunération variable peut
  // être étudiée hors de ce moteur de salaire de base.
  const rangeCeilingUSD = p75 ? Math.max(salaryUSD, p75) : Infinity;
  let targetUSD = Math.min(idealTargetUSD, policyCeilingUSD, rangeCeilingUSD);
  targetUSD = Math.max(targetUSD, salaryUSD);
  const capApplied = idealTargetUSD > targetUSD + 0.01;
  const policyCapApplied = idealTargetUSD > policyCeilingUSD + 0.01;
  const marketCeilingApplied = Number.isFinite(rangeCeilingUSD) && idealTargetUSD > rangeCeilingUSD + 0.01;
  const residualGapUSD = Math.max(0, idealTargetUSD - targetUSD);

  const increase = targetUSD / salaryUSD - 1;
  const lowUSD = Math.min(targetUSD, Math.max(salaryUSD, p25 || targetUSD * 0.97));
  const highUSD = Math.max(targetUSD, Math.min(p75 || targetUSD * 1.05, targetUSD * 1.08));
  const proposedLCY = targetUSD * c.fx;
  const lowLCY = lowUSD * c.fx;
  const highLCY = highUSD * c.fx;
  const confidenceBase = clamp(
    (benchConfidence * bench.confidence * 0.55) + (Math.min(peer.rows.length / CONFIG.minCohort, 1) * peer.confidence * 0.3) + (retention.confidence * 0.15),
    0, 1,
  );
  const confidence = salaryInputFlag ? confidenceBase * 0.5 : confidenceBase;

  const governance = [];
  if (salaryInputFlag) governance.push("Anomalie de saisie possible — vérifier salaire annuel, devise et nombre de zéros avant décision");
  if (confidence < 0.65) governance.push("Validation Reward obligatoire — cohorte ou benchmark proxy");
  if (peer.insufficient) governance.push(`Cohorte sous le minimum de ${CONFIG.minCohort} personnes`);
  if (scenario === "Merit Increase") governance.push("Merit indicatif — performance individuelle absente, budget pays utilisé comme estimation neutre");
  if (policyCapApplied) governance.push(`Besoin théorique supérieur au plafond standard du scénario (${fmtPct(policyCap, 0)}) — reliquat à phaser ou à approuver en exception`);
  if (marketCeilingApplied) governance.push("Plafond P75 atteint — aucune hausse de salaire de base au-delà sans exception Reward");
  if (increase > 0.25) governance.push("Approbation comité / executive selon délégation locale");
  else if (increase > 0.15) governance.push("Revue Reward et Finance");
  if (equityFlag) governance.push("Revue d'équité interne avant décision finale");
  if (roleGenderFlag) governance.push("Revue Pay Gender Equity — écart agrégé supérieur au seuil");
  if (!governance.length) governance.push("Décision dans les seuils — approbation selon délégation locale");

  const result = {
    input, country: c, salaryUSD, peer, bench, retention,
    peerMedian, peerMin, peerMax, peerGap,
    genderMedian, otherGenderMedian, genderRoleGap, candidateEquityGap, equityFlag, roleGenderFlag, equityAdjustment,
    p25, p50, p75, marketCompa, scarcity, benchConfidence, salaryReferenceRatio, salaryInputFlag,
    externalDemand, criticalSkills, riskScore, riskCategory,
    targetUSD, proposedLCY, increase, lowUSD, highUSD, lowLCY, highLCY, confidence, governance, comparisons,
    idealTargetUSD, policyCap, policyCeilingUSD, rangeCeilingUSD: Number.isFinite(rangeCeilingUSD) ? rangeCeilingUSD : null,
    capApplied, policyCapApplied, marketCeilingApplied, residualGapUSD, rationaleCode,
    modelAnalytics: modelAnalytics(),
  };
  result.agents = runSpecialistAgents(result);
  result.orchestration = orchestrateAgentResults(result);
  return result;
}

function runSpecialistAgents(r) {
  const mk = (id, status, confidence, summary, metrics, flags = []) => ({ id, status, confidence: clamp(confidence, 0, 1), summary, metrics, flags });
  return {
    salary_proposal: mk("salary_proposal", r.salaryInputFlag || r.capApplied || r.increase > 0.25 ? "review" : "pass", r.confidence,
      `Proposition ${Math.round(r.proposedLCY)} ${r.country.currency} / ${Math.round(r.targetUSD)} USD`,
      { proposed_lcy: r.proposedLCY, proposed_usd: r.targetUSD, increase_pct: r.increase, low_lcy: r.lowLCY, high_lcy: r.highLCY, theoretical_need_usd: r.idealTargetUSD, residual_gap_usd: r.residualGapUSD, scenario_cap_pct: r.policyCap },
      [r.salaryInputFlag ? "possible_salary_input_error" : null, r.increase > 0.25 ? "increase_above_25pct" : null, r.policyCapApplied ? "scenario_cap_applied" : null, r.marketCeilingApplied ? "p75_ceiling_applied" : null].filter(Boolean)),
    benchmarking: mk("benchmarking", r.p50 == null || r.bench.insufficient ? "review" : "pass", r.benchConfidence * r.bench.confidence,
      `P25 ${Math.round(r.p25 || 0)} · P50 ${Math.round(r.p50 || 0)} · P75 ${Math.round(r.p75 || 0)} USD`,
      { p25_usd: r.p25, p50_usd: r.p50, p75_usd: r.p75, compa_ratio: r.marketCompa, scope: r.bench.label },
      r.p50 == null ? ["market_data_missing"] : (r.bench.insufficient ? ["benchmark_proxy"] : [])),
    increase_planning: mk("increase_planning", r.capApplied || r.increase > r.country.budget + 0.05 ? "review" : "pass", 0.85,
      `Scénario ${r.input.scenario}; budget pays ${fmtPct(r.country.budget)}`,
      { scenario: r.input.scenario, country_budget_pct: r.country.budget, inflation_pct: r.country.inflation, scarcity_pct: r.scarcity, scenario_cap_pct: r.policyCap, residual_gap_usd: r.residualGapUSD },
      [r.increase > r.country.budget + 0.05 ? "above_country_budget" : null, r.capApplied ? "staged_adjustment_required" : null].filter(Boolean)),
    pay_equity: mk("pay_equity", r.equityFlag || r.roleGenderFlag || r.peer.insufficient ? "review" : "pass", r.peer.confidence,
      r.genderRoleGap == null ? "Échantillon genre insuffisant" : `Écart agrégé ${fmtPct(r.genderRoleGap)}`,
      { peer_gap_pct: r.peerGap, gender_gap_pct: r.genderRoleGap, controlled_gender_gap_pct: r.modelAnalytics.payEquity.controlledGap, peer_count: r.peer.rows.length, minimum_cohort: CONFIG.minCohort, equity_adjustment_usd: r.equityAdjustment },
      [r.equityFlag ? "individual_equity_gap" : null, r.roleGenderFlag ? "gender_gap" : null, r.peer.insufficient ? "cohort_below_minimum" : null].filter(Boolean)),
    retention_risk: mk("retention_risk", r.riskCategory === "High" || r.retention.insufficient ? "review" : "pass", r.retention.confidence,
      `${r.input.candidateType === "External" ? "Attraction" : "Retention"} ${r.riskCategory} ${r.riskScore}/100`,
      { score: r.riskScore, category: r.riskCategory, external_demand: r.externalDemand, critical_skills: r.criticalSkills, scope: r.retention.label },
      [r.riskCategory === "High" ? "high_risk" : null, r.retention.insufficient ? "risk_cohort_below_minimum" : null].filter(Boolean)),
  };
}

function orchestrateAgentResults(r) {
  const agents = Object.values(r.agents);
  const conflicts = [];
  if (r.p50 && r.peerMedian && Math.abs(r.p50 / r.peerMedian - 1) > 0.10) conflicts.push({ code: "market_internal_divergence", explanation: "Le benchmark marché et la médiane interne divergent de plus de 10%.", arbitration: "La borne de grade et l’équité interne encadrent la pression marché." });
  if (r.increase > r.country.budget + 0.05) conflicts.push({ code: "budget_recommendation_gap", explanation: "La recommandation dépasse le budget pays de plus de 5 points.", arbitration: "Le besoin structurel est conservé mais passe en exception Finance/Reward." });
  if (r.riskCategory === "High" && r.marketCompa != null && r.marketCompa < CONFIG.targetCompa) conflicts.push({ code: "retention_market_pressure", explanation: "Risque élevé et positionnement sous le marché se renforcent.", arbitration: "Prioriser une revue accélérée sans dépasser le P75 ni la délégation." });
  if (r.capApplied) conflicts.push({ code: "policy_limited_alignment", explanation: "Le besoin théorique dépasse la recommandation applicable dans ce scénario.", arbitration: "Appliquer le montant recommandé maintenant et soumettre le reliquat à phasage ou approbation d’exception." });
  if (r.salaryInputFlag) conflicts.push({ code: "salary_input_anomaly", explanation: "Le salaire saisi est très éloigné du repère P50/pairs.", arbitration: "Suspendre la recommandation finale et vérifier annualisation, devise et ordre de grandeur." });
  const reviewAgents = agents.filter((a) => a.status !== "pass").map((a) => a.id);
  const exception = reviewAgents.length > 0 || conflicts.length > 0 || r.confidence < 0.65 || r.increase > 0.15;
  return {
    decision: exception ? "exception" : "auto_clear",
    review_agents: reviewAgents,
    conflicts,
    explanation: exception
      ? "Le dossier est présenté au Reward Partner car au moins un agent exige une revue ou une contradiction doit être arbitrée."
      : "Les cinq agents convergent, les données sont suffisantes et les seuils de délégation ne sont pas dépassés.",
  };
}

function agentSummaryText(a, r) {
  if (!r) return a.summary;
  switch (a.id) {
    case "salary_proposal": return L(
      `Proposition ${fmtMoney(r.proposedLCY, r.country.currency)} / ${fmtUSD(r.targetUSD)}`,
      `Proposal ${fmtMoney(r.proposedLCY, r.country.currency)} / ${fmtUSD(r.targetUSD)}`);
    case "benchmarking": return `P25 ${fmtUSD(r.p25 || 0)} · P50 ${fmtUSD(r.p50 || 0)} · P75 ${fmtUSD(r.p75 || 0)}`;
    case "increase_planning": return L(
      `Scénario ${scenarioLabel(r.input.scenario)} ; budget pays ${fmtPct(r.country.budget)}`,
      `Scenario ${scenarioLabel(r.input.scenario)}; country budget ${fmtPct(r.country.budget)}`);
    case "pay_equity": return r.genderRoleGap == null
      ? L("Échantillon genre insuffisant", "Insufficient gender sample")
      : L(`Écart agrégé ${fmtPct(r.genderRoleGap)}`, `Aggregate gap ${fmtPct(r.genderRoleGap)}`);
    case "retention_risk": return `${r.input.candidateType === "External" ? L("Attraction", "Attraction") : L("Rétention", "Retention")} ${r.riskCategory} ${r.riskScore}/100`;
    default: return a.summary;
  }
}

function conflictText(c) {
  const copy = {
    market_internal_divergence: [
      "Le benchmark marché et la médiane interne divergent de plus de 10%.", "La borne de grade et l’équité interne encadrent la pression marché.",
      "The market benchmark and internal median diverge by more than 10%.", "Grade boundaries and internal equity constrain market pressure."],
    budget_recommendation_gap: [
      "La recommandation dépasse le budget pays de plus de 5 points.", "Le besoin structurel est conservé mais passe en exception Finance/Reward.",
      "The recommendation exceeds the country budget by more than 5 points.", "The structural need is retained but routed as a Finance/Reward exception."],
    retention_market_pressure: [
      "Risque élevé et positionnement sous le marché se renforcent.", "Prioriser une revue accélérée sans dépasser le P75 ni la délégation.",
      "High risk and below-market positioning reinforce each other.", "Prioritise an accelerated review without exceeding P75 or delegated authority."],
    policy_limited_alignment: [
      "Le besoin théorique dépasse la recommandation applicable dans ce scénario.", "Appliquer le montant recommandé maintenant et soumettre le reliquat à phasage ou approbation d’exception.",
      "The theoretical need exceeds the recommendation applicable to this scenario.", "Apply the recommended amount now and submit the residual for phasing or exception approval."],
    salary_input_anomaly: [
      "Le salaire saisi est très éloigné du repère P50/pairs.", "Suspendre la recommandation finale et vérifier annualisation, devise et ordre de grandeur.",
      "The entered salary is far from the P50/peer reference.", "Pause the final recommendation and verify annualisation, currency and order of magnitude."],
  }[c.code];
  return copy ? { explanation: L(copy[0], copy[2]), arbitration: L(copy[1], copy[3]) } : c;
}

function governanceText(g) {
  if (state.locale !== "en") return g;
  if (g.startsWith("Cohorte sous le minimum")) return `Cohort below the minimum of ${CONFIG.minCohort} people`;
  if (g.startsWith("Besoin théorique supérieur")) return `Theoretical need above the standard scenario cap (${fmtPct(Number((g.match(/\((\d+)%\)/) || [])[1] || 0) / 100, 0)}) — residual must be phased or approved as an exception`;
  const translations = {
    "Approbation comité / executive selon délégation locale": "Committee/executive approval according to local delegation",
    "Revue Reward et Finance": "Reward and Finance review",
    "Revue d'équité interne avant décision finale": "Internal equity review before final decision",
    "Revue Pay Gender Equity — écart agrégé supérieur au seuil": "Pay Gender Equity review — aggregate gap above threshold",
    "Décision dans les seuils — approbation selon délégation locale": "Decision within thresholds — approval under local delegation",
    "Merit indicatif — performance individuelle absente, budget pays utilisé comme estimation neutre": "Indicative merit — individual performance is unavailable, so the country budget is used as a neutral estimate",
    "Plafond P75 atteint — aucune hausse de salaire de base au-delà sans exception Reward": "P75 ceiling reached — no base-salary increase above it without a Reward exception",
    "Anomalie de saisie possible — vérifier salaire annuel, devise et nombre de zéros avant décision": "Possible input anomaly — verify annual salary, currency and number of zeros before making a decision",
  };
  return translations[g] || g;
}

function orchestrationExplanation(r) {
  return r.orchestration.decision === "exception"
    ? L("Le dossier est présenté au Reward Partner car au moins un agent exige une revue ou une contradiction doit être arbitrée.", "The case is routed to the Reward Partner because at least one agent requires review or a conflict must be resolved.")
    : L("Les cinq agents convergent, les données sont suffisantes et les seuils de délégation ne sont pas dépassés.", "All five agents converge, the data is sufficient and delegated thresholds are not exceeded.");
}

/* ---------------- Badges ---------------- */
function badgeFor(flag) {
  const raw = clean(flag);
  if (raw === "—") return `<span class="badge neutral">—</span>`;
  const f = String(raw).toLowerCase();
  if (f.includes("underpay") || f.includes("overpay") || f === "high" || f.includes("above range") || f.includes("high priority") || f.includes("critical") || f.includes("flag:")) return `<span class="badge risk">${esc(raw)}</span>`;
  if (f.includes("review") || f === "medium" || f.includes("below") || f === "draft" || f === "control" || f.includes("monitor") || f.includes("potential")) return `<span class="badge warn">${esc(raw)}</span>`;
  if (f.includes("aligned") || f.includes("no material") || f.includes("within") || f.includes("approval") || f.includes("approved") || f === "low" || f.includes("maintain") || f === "standard" || f === "open") return `<span class="badge ok">${esc(raw)}</span>`;
  return `<span class="badge info">${esc(raw)}</span>`;
}

/* ---------------- Tri ---------------- */
function sortObjects(objects, tab) {
  const s = state.sort[tab];
  if (!s || !s.key) return objects;
  return objects.slice().sort((a, b) => {
    const va = a[s.key], vb = b[s.key];
    const na = num(va), nb = num(vb);
    let cmp;
    if (na != null && nb != null) cmp = na - nb;
    else cmp = String(va ?? "").localeCompare(String(vb ?? ""), "fr", { numeric: true });
    return cmp * s.dir;
  });
}

/* ---------------- Table générique (tri + édition + export) ---------------- */
function dataTable(objects, columns, opts = {}) {
  const tab = opts.tab || "";
  const s = state.sort[tab] || {};

  const rows = objects.map((o) => {
    const tds = columns.map((c) => {
      const v = o[c.key];
      const html = c.render ? c.render(v, o) : esc(clean(v));
      const editable = opts.editable && c.editable !== false && opts.rowKey
        ? `data-edit="${esc(c.key)}" data-sheet="${esc(opts.sheetName)}" data-rowkey="${esc(o[opts.rowKey])}" title="Double-clic pour modifier"` : "";
      const linkable = c.link ? `data-link="${c.link}" data-val="${esc(v)}" title="Ouvrir la fiche"` : "";
      return `<td class="${c.num ? "num" : ""}" ${editable} ${linkable}>${html}</td>`;
    }).join("");
    const sel = opts.selectedKey && o[opts.selectedKey] === opts.selectedValue ? "selected" : "";
    return `<tr class="${sel}">${tds}</tr>`;
  }).join("");

  let groupRow = "";
  if (opts.groups && opts.groups.some((g) => g)) {
    groupRow = `<tr>${opts.groups.map((g, i) => {
      const prev = i > 0 ? opts.groups[i - 1] : null;
      return g && g !== prev ? `<th class="group-row" colspan="${colSpan(opts.groups, i)}">${esc(g)}</th>` : "";
    }).join("")}</tr>`;
  }

  const headCells = columns.map((c) => {
    const arrow = s.key === c.key ? (s.dir === 1 ? " ▲" : " ▼") : "";
    const sortable = tab ? `data-sort="${esc(c.key)}" class="sortable ${c.num ? "num" : ""}"` : `class="${c.num ? "num" : ""}"`;
    return `<th ${sortable}>${esc(uiLabel(c.label))}${arrow}</th>`;
  }).join("");

  return `<div class="table-wrap"><table class="data" data-tab="${esc(tab)}">
    <thead>${groupRow}<tr>${headCells}</tr></thead>
    <tbody>${rows || `<tr><td colspan="${columns.length}">${L("Aucune donnée", "No data")}</td></tr>`}</tbody>
  </table></div>`;
}
function colSpan(groups, from) {
  let n = 0;
  for (let i = from; i < groups.length && groups[i] === groups[from]; i++) n++;
  return n;
}

/* ---------------- Filtres ---------------- */
function filterBar(tab, { search = true, countries = [], families = [], exportFn = null } = {}) {
  const f = state.filters[tab] || {};
  return `<div class="filters">
    ${search ? `<input type="search" placeholder="${L("Rechercher…", "Search…")}" data-f="search" value="${esc(f.search || "")}">` : ""}
    ${countries.length ? `<select data-f="country"><option value="">${L("Pays (tous)", "Country (all)")}</option>${countries.map((c) => `<option ${f.country === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
    ${families.length ? `<select data-f="family"><option value="">${L("Job family (toutes)", "Job family (all)")}</option>${families.map((c) => `<option ${f.family === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
    ${exportFn ? `<button class="btn btn-small" data-export="${exportFn}">${L("Exporter CSV", "Export CSV")}</button>` : ""}
    <span class="count" data-count></span>
  </div>`;
}
function applyFilters(objects, tab, searchKeys) {
  const f = state.filters[tab] || {};
  return objects.filter((o) => {
    if (f.country && o.Country !== f.country) return false;
    if (f.family && o["Job Family"] !== f.family) return false;
    if (f.search) {
      const q = f.search.toLowerCase();
      if (!searchKeys.some((k) => String(o[k] ?? "").toLowerCase().includes(q))) return false;
    }
    return true;
  });
}
const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort();

/* ---------------- Export CSV ---------------- */
function toCSV(objects, columns) {
  const escCsv = (v) => {
    const s = v == null ? "" : String(v);
    return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const head = columns.map((c) => escCsv(c.label)).join(";");
  const body = objects.map((o) => columns.map((c) => escCsv(o[c.key])).join(";")).join("\n");
  return "﻿" + head + "\n" + body;
}
function downloadCSV(filename, csv) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportTable(tab, objects, columns, baseName) {
  const f = state.filters[tab] || {};
  const suffix = [f.country, f.family].filter(Boolean).join("_");
  downloadCSV(`MTN_${baseName}${suffix ? "_" + suffix : ""}_${new Date().toISOString().slice(0, 10)}.csv`, toCSV(objects, columns));
}

/* ---------------- Export fiche (personne / cas) ---------------- */
function kvPairsToCSV(title, sections) {
  const lines = [`"${title}"`, ""];
  sections.forEach(([name, pairs]) => {
    lines.push(`"${name}"`);
    pairs.forEach(([k, v]) => lines.push(`"${String(k).replace(/"/g, '""')}";"${String(v ?? "").replace(/"/g, '""')}"`));
    lines.push("");
  });
  return "﻿" + lines.join("\n");
}

/* ==================================================================
   GRAPHIQUES CANVAS (sans dépendance)
   ================================================================== */
let CHART_SEQ = 0;
function chartCanvas(id, height = 240) {
  return `<canvas id="${id}" class="chart" height="${height}"></canvas>`;
}

function drawBarChart(id, data, opts = {}) {
  const c = document.getElementById(id);
  if (!c || !c.getContext) return;
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth || 600, H = c.height;
  c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.font = "11px Arial";
  const pad = { l: 46, r: 12, t: 14, b: opts.rotate ? 70 : 26 };
  const n = data.length;
  if (!n) { ctx.fillText("Aucune donnée", pad.l, H / 2); return; }
  const max = Math.max(...data.map((d) => d.value), 1);
  const bw = (W - pad.l - pad.r) / n;
  // grille + labels Y
  ctx.fillStyle = "#9a9a9a";
  for (let g = 0; g <= 4; g++) {
    const y = pad.t + (H - pad.t - pad.b) * (1 - g / 4);
    ctx.strokeStyle = "#efefef";
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillText(opts.fmt ? opts.fmt(max * g / 4) : Math.round(max * g / 4), 4, y + 4);
  }
  data.forEach((d, i) => {
    const h = (H - pad.t - pad.b) * (d.value / max);
    const x = pad.l + i * bw + bw * 0.15, y = H - pad.b - h, w = bw * 0.7;
    ctx.fillStyle = d.color || "#FFCC00";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "#000"; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = "#000";
    const label = d.label.length > 12 ? d.label.slice(0, 11) + "…" : d.label;
    ctx.save();
    ctx.translate(x, H - pad.b + 6);
    if (opts.rotate) { ctx.rotate(-Math.PI / 4); ctx.fillText(label, -ctx.measureText(label).width, 18); }
    else ctx.fillText(label, x, H - 8);
    ctx.restore();
  });
}

function drawDonut(id, data, opts = {}) {
  const c = document.getElementById(id);
  if (!c || !c.getContext) return;
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth || 260, H = c.height;
  c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext("2d");
  ctx.scale(dpr, dpr);
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const cx = W / 2 - 60, cy = H / 2, r = Math.min(cx, cy) - 12, ir = r * 0.58;
  let a = -Math.PI / 2;
  data.forEach((d) => {
    const a2 = a + (d.value / total) * Math.PI * 2;
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.moveTo(cx, cy); ctx.arc(cx, cy, r, a, a2); ctx.closePath(); ctx.fill();
    a = a2;
  });
  ctx.fillStyle = "#fff";
  ctx.beginPath(); ctx.arc(cx, cy, ir, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#000"; ctx.font = "bold 16px Arial"; ctx.textAlign = "center";
  ctx.fillText(opts.centerLabel || fmtNum(total), cx, cy + 5);
  ctx.textAlign = "left"; ctx.font = "11px Arial";
  data.forEach((d, i) => {
    const y = 22 + i * 20;
    ctx.fillStyle = d.color; ctx.fillRect(W - 110, y - 9, 12, 12);
    ctx.fillStyle = "#000";
    const pct = (d.value / total * 100).toFixed(0) + "%";
    ctx.fillText(`${d.label} — ${d.value} (${pct})`, W - 94, y + 2);
  });
}

function drawScatter(id, points, opts = {}) {
  const c = document.getElementById(id);
  if (!c || !c.getContext) return;
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth || 600, H = c.height;
  c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.font = "11px Arial";
  const pad = { l: 52, r: 14, t: 12, b: 30 };
  if (!points.length) { ctx.fillText("Aucune donnée", pad.l, H / 2); return; }
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
  const X = (v) => pad.l + (v - xmin) / ((xmax - xmin) || 1) * (W - pad.l - pad.r);
  const Y = (v) => H - pad.b - (v - ymin) / ((ymax - ymin) || 1) * (H - pad.t - pad.b);
  for (let g = 0; g <= 4; g++) {
    const y = pad.t + (H - pad.t - pad.b) * g / 4;
    ctx.strokeStyle = "#efefef"; ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillStyle = "#9a9a9a";
    const yv = ymax - (ymax - ymin) * g / 4;
    ctx.fillText(opts.fmtY ? opts.fmtY(yv) : yv.toFixed(2), 4, y + 4);
    const xv = xmin + (xmax - xmin) * g / 4;
    ctx.fillText(opts.fmtX ? opts.fmtX(xv) : Math.round(xv), pad.l + (W - pad.l - pad.r) * g / 4 - 10, H - 10);
  }
  ctx.fillStyle = "#6E6E6E";
  ctx.fillText(opts.xLabel || "X", W - pad.r - 60, H - 10);
  ctx.fillText(opts.yLabel || "Y", 4, pad.t + 2);
  points.forEach((p) => {
    ctx.fillStyle = p.color || "#FFCC00";
    ctx.strokeStyle = "#000";
    ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  });
}

/* ==================================================================
   VUES
   ================================================================== */

/* ---------- 0. Assistant de décision — saisie minimale ---------- */
function decisionResultSections(r) {
  return [
    ["Contexte et saisie", [
      ["Pays / OpCo", r.input.country], ["Type candidat", r.input.candidateType], ["Scénario Reward", r.input.scenario], ["Grade", r.input.grade],
      ["Job family", r.input.family], ["Genre", r.input.gender], ["Salaire actuel (LCY)", r.input.salary],
      ["Devise", r.country.currency], ["Salaire actuel (USD)", r.salaryUSD],
    ]],
    ["Recommandation salariale", [
      ["Salaire proposé (LCY)", r.proposedLCY], ["Salaire proposé (USD)", r.targetUSD],
      ["Augmentation recommandée", r.increase], ["Plafond scénario", r.policyCap],
      ["Besoin théorique USD", r.idealTargetUSD], ["Reliquat non appliqué USD", r.residualGapUSD],
      ["Borne basse LCY", r.lowLCY], ["Borne basse USD", r.lowUSD], ["Borne haute LCY", r.highLCY], ["Borne haute USD", r.highUSD],
    ]],
    ["Benchmark marché", [
      ["Minimum / P25 USD", r.p25], ["Médiane / P50 USD", r.p50], ["Maximum / P75 USD", r.p75],
      ["Compa-ratio vs P50", r.marketCompa], ["Cohorte utilisée", r.bench.label],
    ]],
    ["Pairs internes et équité", [
      ["Nombre de pairs", r.peer.rows.length], ["Médiane pairs USD", r.peerMedian], ["Écart vs pairs", r.peerGap],
      ["Médiane même genre USD", r.genderMedian], ["Médiane autre genre USD", r.otherGenderMedian],
      ["Écart genre du rôle", r.genderRoleGap], ["Ajustement équité USD", r.equityAdjustment],
    ]],
    ["Rétention et gouvernance", [
      ["Score risque", r.riskScore], ["Catégorie", r.riskCategory], ["Confiance", r.confidence],
      ["Inflation", r.country.inflation], ["Budget pays", r.country.budget], ["Prime de rareté", r.scarcity],
      ...r.governance.map((g, i) => [`Règle ${i + 1}`, g]),
    ]],
    ["Benchmark pays", [
      ["Périmètre", r.comparisons.country.label], ["Effectif interne", r.comparisons.country.count],
      ["Médiane interne LCY", r.comparisons.country.salaryMedian == null ? null : r.comparisons.country.salaryMedian * r.country.fx], ["Médiane interne USD", r.comparisons.country.salaryMedian],
      ["Médiane marché LCY", r.comparisons.country.marketMedian == null ? null : r.comparisons.country.marketMedian * r.country.fx], ["Médiane marché USD", r.comparisons.country.marketMedian],
    ]],
    ["Benchmark métier", [
      ["Périmètre", r.comparisons.job.label], ["Effectif interne", r.comparisons.job.count],
      ["Médiane interne LCY", r.comparisons.job.salaryMedian == null ? null : r.comparisons.job.salaryMedian * r.country.fx], ["Médiane interne USD", r.comparisons.job.salaryMedian],
      ["Médiane marché LCY", r.comparisons.job.marketMedian == null ? null : r.comparisons.job.marketMedian * r.country.fx], ["Médiane marché USD", r.comparisons.job.marketMedian],
    ]],
    ["Orchestration multi-agent", [
      ["Décision", r.orchestration.decision], ["Explication", r.orchestration.explanation],
      ...Object.values(r.agents).map((a) => [`Agent ${a.id}`, `${a.status} · ${a.summary}`]),
      ...r.orchestration.conflicts.map((c, i) => [`Contradiction ${i + 1}`, `${c.explanation} Arbitrage : ${c.arbitration}`]),
    ]],
  ];
}

function decisionNarrative(r) {
  const external = r.input.candidateType === "External";
  const riskKind = L(external ? "risque d'attraction / refus" : "risque de rétention", external ? "offer-acceptance risk" : "retention risk");
  const marketText = r.marketCompa == null ? L("benchmark marché indisponible", "market benchmark unavailable") :
    L(`compa-ratio ${fmtRatio(r.marketCompa)} vs médiane marché`, `compa-ratio ${fmtRatio(r.marketCompa)} versus market median`);
  const equityText = r.equityFlag
    ? L(`écart interne défavorable de ${fmtPct(Math.abs(r.candidateEquityGap))}`, `adverse internal gap of ${fmtPct(Math.abs(r.candidateEquityGap))}`)
    : L("pas d'écart individuel matériel au seuil configuré", "no material individual gap at the configured threshold");
  return `<strong>${r.salaryInputFlag ? L("Recommandation suspendue — donnée à vérifier", "Recommendation paused — verify input") : L("Recommandation consolidée", "Consolidated recommendation")}</strong><br>
    ${L("Proposer", "Propose")} <strong>${fmtMoney(r.proposedLCY, r.country.currency)}</strong> (${fmtUSD(r.targetUSD)}), soit
    <strong>+${fmtPct(r.increase)}</strong>. ${L("La recommandation combine", "The recommendation combines")} ${marketText}, ${L("la médiane des pairs", "the peer median")},
    ${L("l'inflation", "inflation")} ${fmtPct(r.country.inflation)}, ${L("la rareté", "scarcity")} ${fmtPct(r.scarcity)} ${L("et le", "and")} ${riskKind}
    ${r.riskCategory} (${r.riskScore}/100). Pay equity: ${equityText}.${r.capApplied ? `<br><strong>${L("Réalisme budgétaire", "Budget realism")}:</strong> ${L("le besoin théorique", "the theoretical need")} ${fmtDual(r.idealTargetUSD, r.country)} ${L("a été limité par le plafond du scénario/P75. Reliquat à phaser", "was limited by the scenario/P75 cap. Residual to phase")}: ${fmtDual(r.residualGapUSD, r.country)}.` : ""}<br>
    <span class="decision-caveat">${L("Aide à la décision, pas approbation automatique", "Decision support, not automatic approval")}. ${L("Confiance", "Confidence")} ${fmtPct(r.confidence, 0)} ; ${esc(r.governance.map(governanceText).join(" · "))}.</span>`;
}

function comparisonDashboard(r) {
  const items = [
    [L("Salaire actuel", "Current salary"), r.salaryUSD, "current"],
    [L("Médiane pairs", "Peer median"), r.peerMedian, "peer"],
    [L("Benchmark pays", "Country benchmark"), r.comparisons.country.marketMedian, "country"],
    [L("Benchmark métier", "Job benchmark"), r.comparisons.job.marketMedian, "job"],
    [L("Marché P50", "Market P50"), r.p50, "market"],
    ...(r.capApplied ? [[L("Besoin théorique", "Theoretical need"), r.idealTargetUSD, "need"]] : []),
    [L("Proposition", "Proposal"), r.targetUSD, "proposal"],
  ].filter((x) => num(x[1]) != null);
  const max = Math.max(...items.map((x) => x[1]), 1);
  return `<div class="comparison-chart">${items.map(([label, value, cls]) => `<div class="compare-row"><span>${esc(label)}</span><div class="compare-track"><i class="${cls}" style="width:${Math.max(4, value / max * 100).toFixed(1)}%"></i></div><strong>${fmtDual(value, r.country)}</strong></div>`).join("")}</div>`;
}

function viewAdvisor() {
  const countries = uniq(rows("01_Country_Config").map((o) => o.Country));
  const grades = uniq(rows("02_Employee_Master").map((o) => o["Grade/Level"]));
  const families = uniq(rows("02_Employee_Master").map((o) => o["Job Family"]));
  const d = state.decisionDraft, c = countryAssumptions(d.country), r = state.decisionResult;
  const opts = (values, selected) => values.map((v) => `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(v)}</option>`).join("");
  const moneyList = (pairs) => `<dl class="result-list">${pairs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${num(v) == null ? "—" : fmtDual(v, r.country)}</dd>`).join("")}</dl>`;

  let result = `<div class="advisor-empty"><div class="advisor-empty-icon">AI</div><h3>${L("Prêt à analyser un nouveau cas", "Ready to analyse a new case")}</h3><p>${L("Les cinq agents croiseront les données du pays pour produire une recommandation unique et explicable.", "Five specialist agents will combine country data into one explainable recommendation.")}</p><div class="agent-flow"><span>1 · Salary proposal</span><span>2 · Benchmarking</span><span>3 · Increase planning</span><span>4 · Pay equity</span><span>5 · Retention risk</span></div></div>`;

  if (r) {
    const marketPosition = r.marketCompa == null ? L("Non disponible", "Unavailable") : r.marketCompa < 0.85 ? L("Sous le marché", "Below market") : r.marketCompa > 1.15 ? L("Au-dessus du marché", "Above market") : L("Dans le marché", "Within market");
    const genderDetail = r.genderRoleGap == null ? L(`Échantillon insuffisant (${r.peer.rows.length} pairs)`, `Insufficient sample (${r.peer.rows.length} peers)`) : `${r.input.gender} vs ${L("autres genres", "other genders")} : ${(r.genderRoleGap > 0 ? "+" : "") + fmtPct(r.genderRoleGap)}`;
    const agentNames = { salary_proposal: "Salary Proposal", benchmarking: "Benchmarking", increase_planning: "Increase Planning", pay_equity: "Pay Equity", retention_risk: "Retention Risk" };
    result = `<div class="advisor-result-head"><div><span class="eyebrow">${L("Décision recommandée", "Recommended decision")}</span><h3>${fmtMoney(r.proposedLCY, r.country.currency)}</h3><p>${fmtUSD(r.targetUSD)} · +${fmtPct(r.increase)} · ${esc(scenarioLabel(r.input.scenario))}</p></div><div class="confidence"><span>${L("Confiance des données", "Data confidence")}</span><strong>${fmtPct(r.confidence, 0)}</strong><div class="meter ${r.confidence >= .75 ? "ok" : r.confidence >= .6 ? "warn" : "risk"}"><span style="width:${(r.confidence * 100).toFixed(0)}%"></span></div></div></div>
      ${r.salaryInputFlag ? `<div class="decision-caveat"><strong>${L("RECOMMANDATION À SUSPENDRE", "PAUSE RECOMMENDATION")}</strong> — ${L("le salaire est très éloigné du P50/pairs. Vérifiez s’il est annuel, dans la bonne devise et sans zéro manquant.", "the salary is far from P50/peers. Verify that it is annual, in the correct currency and has no missing zero.")}</div>` : ""}
      <div class="decision-kpis">
        <article><span>${L("Proposition réaliste", "Realistic proposal")}</span><strong>+${fmtPct(r.increase)}</strong><small>${fmtMoney(r.lowLCY, r.country.currency)} – ${fmtMoney(r.highLCY, r.country.currency)}<br>${fmtUSD(r.lowUSD)} – ${fmtUSD(r.highUSD)}${r.capApplied ? `<br>${L("Reliquat", "Residual")}: ${fmtDual(r.residualGapUSD, r.country)}` : ""}</small></article>
        <article><span>${L("Position marché", "Market position")}</span><strong>${esc(marketPosition)}</strong><small>${r.marketCompa == null ? L("Pas de P50", "No P50") : "Compa-ratio " + fmtRatio(r.marketCompa)}</small></article>
        <article><span>${r.input.candidateType === "External" ? L("Risque d’attraction", "Attraction risk") : L("Risque de rétention", "Retention risk")}</span><strong>${badgeFor(r.riskCategory)}</strong><small>Score ${r.riskScore}/100</small></article>
        <article><span>Pay gender equity</span><strong>${badgeFor(r.roleGenderFlag ? "Review" : r.genderRoleGap == null ? "Insufficient data" : "Aligned")}</strong><small>${esc(genderDetail)}</small></article>
      </div>
      <section class="pro-dashboard"><div class="dashboard-head"><div><span class="eyebrow">${L("Dashboard comparatif", "Comparison dashboard")}</span><h3>${L("Pays, métier et marché", "Country, job and market")}</h3></div><span class="badge ${r.orchestration.decision === "auto_clear" ? "ok" : "warn"}">${r.orchestration.decision === "auto_clear" ? "AUTO-CLEAR" : "EXCEPTION"}</span></div>${comparisonDashboard(r)}</section>
      <div class="advisor-sections">
        <section class="analysis-panel"><div class="panel-number">01</div><div><h4>${L("Comparaison aux pairs internes", "Internal peer comparison")}</h4><p class="source-scope">${esc(r.peer.label)} · ${r.peer.rows.length} ${L("pairs", "peers")}</p></div>${moneyList([[L("Minimum", "Minimum"), r.peerMin], [L("Médiane", "Median"), r.peerMedian], [L("Maximum", "Maximum"), r.peerMax]])}<dl class="result-list compact"><dt>${L("Écart du candidat", "Candidate gap")}</dt><dd>${r.peerGap == null ? "—" : (r.peerGap > 0 ? "+" : "") + fmtPct(r.peerGap)}</dd></dl></section>
        <section class="analysis-panel"><div class="panel-number">02</div><div><h4>${L("Benchmark marché", "Market benchmark")}</h4><p class="source-scope">${esc(r.bench.label)} · ${r.bench.rows.length} benchmark(s)</p></div>${moneyList([["P25", r.p25], ["P50", r.p50], ["P75", r.p75]])}</section>
        <section class="analysis-panel"><div class="panel-number">03</div><div><h4>${L("Facteurs et garde-fous", "Factors and guardrails")}</h4><p class="source-scope">${esc(r.input.country)} · ${esc(scenarioLabel(r.input.scenario))}</p></div><dl class="result-list"><dt>${L("Inflation", "Inflation")}</dt><dd>${fmtPct(r.country.inflation)}</dd><dt>${L("Budget pays", "Country budget")}</dt><dd>${fmtPct(r.country.budget)}</dd><dt>${L("Plafond scénario", "Scenario cap")}</dt><dd>${fmtPct(r.policyCap, 0)}</dd><dt>${L("Besoin théorique", "Theoretical need")}</dt><dd>${fmtDual(r.idealTargetUSD, r.country)}</dd><dt>${L("Reliquat à phaser", "Residual to phase")}</dt><dd>${fmtDual(r.residualGapUSD, r.country)}</dd><dt>${L("Prime de rareté", "Scarcity premium")}</dt><dd>${fmtPct(r.scarcity)}</dd></dl></section>
        <section class="analysis-panel"><div class="panel-number">04</div><div><h4>${L("Équité contrôlée", "Controlled pay equity")}</h4><p class="source-scope">${L("Régression : grade, métier, pays, ancienneté, performance", "Regression: grade, job, country, tenure, performance")}</p></div><dl class="result-list"><dt>${L("Écart brut", "Raw gap")}</dt><dd>${fmtPct(r.modelAnalytics.payEquity.rawGap)}</dd><dt>${L("Écart contrôlé", "Controlled gap")}</dt><dd>${fmtPct(r.modelAnalytics.payEquity.controlledGap)}</dd><dt>${L("IC 95%", "95% CI")}</dt><dd>${fmtPct(r.modelAnalytics.payEquity.ciLow)} – ${fmtPct(r.modelAnalytics.payEquity.ciHigh)}</dd><dt>${L("Ajustement individuel", "Individual adjustment")}</dt><dd>${fmtDual(r.equityAdjustment, r.country)}</dd></dl></section>
        <section class="analysis-panel"><div class="panel-number">05</div><div><h4>${L("Benchmark pays", "Country benchmark")}</h4><p class="source-scope">${esc(r.comparisons.country.label)} · n=${r.comparisons.country.count}</p></div>${moneyList([[L("Médiane interne", "Internal median"), r.comparisons.country.salaryMedian], [L("Médiane marché", "Market median"), r.comparisons.country.marketMedian]])}</section>
        <section class="analysis-panel"><div class="panel-number">06</div><div><h4>${L("Benchmark métier", "Job benchmark")}</h4><p class="source-scope">${esc(r.comparisons.job.label)} · n=${r.comparisons.job.count}</p></div>${moneyList([[L("Médiane interne", "Internal median"), r.comparisons.job.salaryMedian], [L("Médiane marché", "Market median"), r.comparisons.job.marketMedian]])}</section>
      </div>
      <section class="agent-orchestration"><div class="dashboard-head"><div><span class="eyebrow">${L("Orchestration structurée", "Structured orchestration")}</span><h3>${L("Décision des cinq agents", "Five-agent decision")}</h3></div></div><div class="agent-result-grid">${Object.values(r.agents).map((a) => `<article><div><strong>${agentNames[a.id]}</strong>${badgeFor(a.status === "pass" ? "Aligned" : "Review")}</div><p>${esc(agentSummaryText(a, r))}</p><small>${L("Confiance", "Confidence")} ${fmtPct(a.confidence, 0)}${a.flags.length ? ` · ${esc(a.flags.join(", "))}` : ""}</small></article>`).join("")}</div>${r.orchestration.conflicts.length ? `<div class="conflict-list"><h4>${L("Contradictions détectées et arbitrages", "Detected conflicts and arbitration")}</h4>${r.orchestration.conflicts.map((x) => { const t = conflictText(x); return `<p><strong>${esc(t.explanation)}</strong><br>${esc(t.arbitration)}</p>`; }).join("")}</div>` : `<p class="orchestration-clear">${esc(orchestrationExplanation(r))}</p>`}</section>
      <div class="narrative">${decisionNarrative(r)}</div>
      <div class="governance-box"><h4>${L("Contrôles avant approbation", "Controls before approval")}</h4><ul>${r.governance.map((g) => `<li>${esc(governanceText(g))}</li>`).join("")}</ul></div>
      <div class="advisor-actions"><button class="btn btn-dark" id="exportAdvisor">${L("Exporter l’analyse (CSV)", "Export analysis (CSV)")}</button><button class="btn" id="printAdvisor">${L("Imprimer / PDF", "Print / PDF")}</button><button class="btn" id="advisorCopilot">${L("Approfondir dans le Copilot", "Explore in Copilot")}</button></div>`;
  }

  const scenarioOptions = REWARD_SCENARIOS.map((s) => `<option value="${s.id}" ${s.id === d.scenario ? "selected" : ""}>${esc(state.locale === "en" ? s.en : s.fr)}</option>`).join("");
  return `<div class="advisor-hero"><div><span class="eyebrow">MTN Reward Decision Studio</span><h2>${L("Une décision salariale complète,", "A complete reward decision,")}<br>${L("à partir de 4 informations.", "from four data points.")}</h2><p>${L("Analyse cas par cas et en masse, fondée sur les données Reward du pays.", "Individual and batch analysis grounded in country Reward data.")}</p></div><div class="hero-badge"><strong>5</strong><span>${L("agents spécialisés", "specialist agents")}<br>${L("en une recommandation", "one recommendation")}</span></div></div>
    <div class="advisor-layout"><form id="advisorForm" class="advisor-form"><div class="form-head"><div><span class="eyebrow">${L("Nouveau cas", "New case")}</span><h3>${L("Profil à analyser", "Profile to analyse")}</h3></div><span class="badge mtn">${L("Données minimales", "Minimum data")}</span></div>
      <div class="context-fields"><label><span>${L("Pays / OpCo", "Country / OpCo")} <em>${L("contexte", "context")}</em></span><select name="country">${opts(countries, d.country)}</select></label><label><span>${L("Scénario Reward", "Reward scenario")} <em>${L("contexte", "context")}</em></span><select name="scenario">${scenarioOptions}</select></label><fieldset class="context-span"><legend>${L("Type de candidat", "Candidate type")} <em>${L("dérivé du scénario", "derived from scenario")}</em></legend><div class="segmented"><label><input type="radio" name="candidateType" value="Internal" ${d.candidateType === "Internal" ? "checked" : ""}><span>${L("Interne", "Internal")}</span></label><label><input type="radio" name="candidateType" value="External" ${d.candidateType === "External" ? "checked" : ""}><span>${L("Externe", "External")}</span></label></div></fieldset></div>
      <div class="form-divider"><span>${L("4 informations candidat", "4 candidate data points")}</span></div><label><span>1. ${L("Salaire actuel", "Current salary")} <strong>*</strong></span><div class="input-suffix"><input name="salary" type="number" min="1" step="any" inputmode="decimal" required value="${esc(d.salary)}" placeholder="Ex. 850 000"><b>${esc(c.currency)}</b></div><small>${L("Salaire annuel brut en devise locale", "Annual gross base salary in local currency")}</small></label>
      <div class="form-grid"><label><span>2. ${L("Grade / niveau", "Grade / level")} <strong>*</strong></span><select name="grade" required>${opts(grades, d.grade)}</select><small>${d.scenario === "Promotion" ? L("Grade cible pour une promotion", "Target grade for a promotion") : ""}</small></label><label><span>3. Job family <strong>*</strong></span><select name="family" required>${opts(families, d.family)}</select></label></div>
      <label><span>4. ${L("Genre", "Gender")} <strong>*</strong></span><select name="gender" required>${opts(["Female", "Male", "Non-binary", "Not disclosed"], d.gender)}</select><small>${L("Utilisé uniquement pour le contrôle d’équité agrégé.", "Used only for aggregate pay-equity control.")}</small></label><button class="btn btn-dark advisor-submit" type="submit"><span>${L("Analyser avec les 5 agents", "Analyse with 5 agents")}</span><b>→</b></button>${r ? `<button class="advisor-reset" type="button" id="resetAdvisor">${L("Effacer et recommencer", "Clear and restart")}</button>` : ""}<p class="privacy-note">${L("Aide à la décision : aucune décision d’emploi ne doit être automatisée sur la base du genre.", "Decision support: no employment decision may be automated on the basis of gender.")}</p></form><div class="advisor-output" aria-live="polite">${result}</div></div>`;
}

/* ---------- Analyse en masse — 50 à 500+ cas ---------- */
const batchKey = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
function batchValue(row, aliases) {
  const map = Object.fromEntries(Object.entries(row).map(([k, v]) => [batchKey(k), v]));
  for (const a of aliases) if (map[batchKey(a)] != null && map[batchKey(a)] !== "") return map[batchKey(a)];
  return null;
}
function normalizeScenario(value, candidateType) {
  const k = batchKey(value);
  const aliases = {
    promotion: "Promotion", externalrecruitment: "External Recruitment", recrutementexterne: "External Recruitment", recrutement: "External Recruitment",
    counteroffer: "Counter-offer", contreoffre: "Counter-offer", marketadjustment: "Market Adjustment", ajustementmarche: "Market Adjustment",
    equitycorrection: "Equity Correction", correctiondequite: "Equity Correction", meritincrease: "Merit Increase", merit: "Merit Increase",
  };
  return aliases[k] || (/external|externe/i.test(String(candidateType || "")) ? "External Recruitment" : "Merit Increase");
}
function normalizeBatchInput(row, index) {
  const countryRaw = batchValue(row, ["Country", "Pays", "OpCo"]);
  const country = rows("01_Country_Config").map((o) => o.Country).find((c) => batchKey(c) === batchKey(countryRaw));
  const salaryRaw = batchValue(row, ["Current Salary LCY", "Current Annual Salary", "Salaire actuel", "Salaire actuel LCY", "Salary"]);
  const salary = Number(String(salaryRaw ?? "").replace(/\s/g, "").replace(",", "."));
  const candidateType = batchValue(row, ["Candidate Type", "Type candidat", "Internal External"]);
  const scenario = normalizeScenario(batchValue(row, ["Scenario", "Reward Scenario", "Scénario"]), candidateType);
  return {
    id: String(batchValue(row, ["Case ID", "ID", "Case", "Cas"]) || `BATCH-${String(index + 1).padStart(4, "0")}`),
    country, candidateType: REWARD_SCENARIOS.find((s) => s.id === scenario)?.type || "Internal", scenario, salary,
    grade: String(batchValue(row, ["Grade", "Grade Level", "Level", "Niveau"]) || "").trim(),
    family: String(batchValue(row, ["Job Family", "Family", "Famille métier", "Metier"]) || "").trim(),
    gender: String(batchValue(row, ["Gender", "Genre", "Sex"]) || "Not disclosed").trim(),
    sourceRow: index + 2,
  };
}
function runBatchAnalysis(rawRows, source = "upload") {
  const inputs = rawRows.slice(0, 1000).map(normalizeBatchInput);
  const results = inputs.map((input) => {
    try {
      if (!input.country) throw new Error(L("Pays inconnu ou absent", "Unknown or missing country"));
      if (!input.grade || !input.family) throw new Error(L("Grade ou job family absent", "Missing grade or job family"));
      const result = analyzeRewardCase(input);
      return { id: input.id, input, result, error: null, exception: result.orchestration.decision === "exception" };
    } catch (e) { return { id: input.id, input, result: null, error: e.message, exception: true }; }
  });
  state.batch = { source, inputs, results, showAll: false };
  return results;
}
function batchFlat(item) {
  const r = item.result, i = item.input;
  if (!r) return { "Case ID": item.id, Country: i.country || "—", Scenario: i.scenario, Status: "ERROR", Exception: "Yes", Error: item.error };
  return {
    "Case ID": item.id, Country: i.country, Currency: r.country.currency, Scenario: i.scenario, "Candidate Type": i.candidateType,
    Grade: i.grade, "Job Family": i.family, Gender: i.gender,
    "Current Salary LCY": i.salary, "Current Salary USD": r.salaryUSD,
    "Proposed Salary LCY": r.proposedLCY, "Proposed Salary USD": r.targetUSD, "Increase %": r.increase,
    "Scenario Cap %": r.policyCap, "Theoretical Need LCY": r.idealTargetUSD * r.country.fx, "Theoretical Need USD": r.idealTargetUSD,
    "Residual Gap LCY": r.residualGapUSD * r.country.fx, "Residual Gap USD": r.residualGapUSD, "Cap Applied": r.capApplied ? "Yes" : "No",
    "Range Low LCY": r.lowLCY, "Range Low USD": r.lowUSD, "Range High LCY": r.highLCY, "Range High USD": r.highUSD,
    "Peer Median LCY": r.peerMedian == null ? null : r.peerMedian * r.country.fx, "Peer Median USD": r.peerMedian,
    "Country Benchmark LCY": r.comparisons.country.marketMedian == null ? null : r.comparisons.country.marketMedian * r.country.fx, "Country Benchmark USD": r.comparisons.country.marketMedian,
    "Job Benchmark LCY": r.comparisons.job.marketMedian == null ? null : r.comparisons.job.marketMedian * r.country.fx, "Job Benchmark USD": r.comparisons.job.marketMedian,
    "Market P50 LCY": r.p50 == null ? null : r.p50 * r.country.fx, "Market P50 USD": r.p50,
    "Retention Risk Score": r.riskScore, "Risk Category": r.riskCategory, "Pay Equity Flag": r.equityFlag || r.roleGenderFlag ? "Review" : "Aligned",
    "Salary Input Flag": r.salaryInputFlag ? "Review annualisation/currency" : "OK", "Salary vs Reference Ratio": r.salaryReferenceRatio,
    Confidence: r.confidence, Exception: item.exception ? "Yes" : "No", "Review Agents": r.orchestration.review_agents.join(", "),
    "Conflict Count": r.orchestration.conflicts.length, Governance: r.governance.join(" | "), Error: "",
  };
}
function demoBatchRows(n = 50) {
  const scenarios = REWARD_SCENARIOS.map((s) => s.id);
  return rows("02_Employee_Master").slice(0, n).map((o, i) => ({
    "Case ID": `DEMO-${String(i + 1).padStart(3, "0")}`, Country: o.Country, Scenario: scenarios[i % scenarios.length],
    "Current Salary LCY": o["Current Base Salary LCY"], Grade: o["Grade/Level"], "Job Family": o["Job Family"], Gender: o.Gender,
  }));
}
function batchBars(data, key) {
  const groups = {};
  data.forEach((x) => { const k = x.input[key] || "n/a"; groups[k] = groups[k] || { total: 0, exceptions: 0 }; groups[k].total++; if (x.exception) groups[k].exceptions++; });
  const max = Math.max(...Object.values(groups).map((x) => x.total), 1);
  return Object.entries(groups).sort((a, b) => b[1].total - a[1].total).map(([k, v]) => `<div class="batch-bar"><span>${esc(key === "scenario" ? scenarioLabel(k) : k)}</span><div><i style="width:${v.total / max * 100}%"></i><b style="width:${v.exceptions / max * 100}%"></b></div><strong>${v.exceptions}/${v.total}</strong></div>`).join("");
}
function viewBatch() {
  const all = state.batch.results;
  if (!all.length) return `<div class="batch-hero"><div><span class="eyebrow">${L("ANALYSE EN MASSE", "BULK ANALYSIS")}</span><h2>${L("500 décisions. Seulement les exceptions à revoir.", "500 decisions. Only exceptions to review.")}</h2><p>${L("Importez un fichier Excel ou CSV. Les cinq agents analysent chaque ligne, l’orchestrateur arbitre et la file Reward ne conserve que les dossiers nécessitant une décision humaine.", "Import an Excel or CSV file. Five agents analyse every row, the orchestrator resolves conflicts, and Reward sees only cases requiring human judgement.")}</p></div><div class="batch-upload-card"><input type="file" id="batchUpload" accept=".xlsx,.xls,.csv" hidden><label class="btn btn-dark" for="batchUpload">${L("Charger Excel / CSV", "Upload Excel / CSV")}</label><button class="btn" id="batchTemplate">${L("Télécharger le modèle", "Download template")}</button><button class="btn" id="batchDemo">${L("Tester avec 50 cas", "Try 50 demo cases")}</button><small>${L("Colonnes : Case ID, Country, Scenario, Current Salary LCY, Grade, Job Family, Gender. Maximum 1 000 lignes.", "Columns: Case ID, Country, Scenario, Current Salary LCY, Grade, Job Family, Gender. Maximum 1,000 rows.")}</small></div></div>`;

  const valid = all.filter((x) => x.result), exceptions = all.filter((x) => x.exception), visible = state.batch.showAll ? all : exceptions;
  const monitoring = modelAnalytics();
  const avgInc = avg(valid.map((x) => x.result.increase)), totalCostUSD = valid.reduce((s, x) => s + Math.max(0, x.result.targetUSD - x.result.salaryUSD), 0);
  const highRisk = valid.filter((x) => x.result.riskCategory === "High").length, equity = valid.filter((x) => x.result.equityFlag || x.result.roleGenderFlag).length;
  const byCountry = {};
  valid.forEach((x) => { const k = x.input.country, r = x.result; byCountry[k] = byCountry[k] || { currency: r.country.currency, fx: r.country.fx, costUSD: 0, n: 0 }; byCountry[k].costUSD += Math.max(0, r.targetUSD - r.salaryUSD); byCountry[k].n++; });
  const countryRows = Object.entries(byCountry).sort((a, b) => b[1].costUSD - a[1].costUSD).map(([country, v]) => `<tr><td>${esc(country)}</td><td class="num">${v.n}</td><td class="num">${fmtMoney(v.costUSD * v.fx, v.currency)}</td><td class="num">${fmtUSD(v.costUSD)}</td></tr>`).join("");
  const tableRows = visible.map((x, idx) => {
    const r = x.result;
    return `<tr><td><button class="link-btn" data-batch-open="${all.indexOf(x)}">${esc(x.id)}</button></td><td>${esc(x.input.country || "—")}</td><td>${esc(scenarioLabel(x.input.scenario))}</td><td>${esc(x.input.grade)}</td><td>${esc(x.input.family)}</td><td class="num">${r ? fmtMoney(x.input.salary, r.country.currency) : "—"}<small>${r ? fmtUSD(r.salaryUSD) : ""}</small></td><td class="num">${r ? fmtMoney(r.proposedLCY, r.country.currency) : "—"}<small>${r ? fmtUSD(r.targetUSD) : ""}</small></td><td class="num">${r ? fmtPct(r.increase) : "—"}</td><td>${r ? badgeFor(r.riskCategory) : badgeFor("Error")}</td><td>${r ? badgeFor(x.exception ? "Review" : "Aligned") : badgeFor("Error")}</td><td>${esc(x.error || (r.orchestration.review_agents.join(", ") || L("Aucune exception", "No exception")))}</td></tr>`;
  }).join("");
  return `<div class="section-title"><h2>${L("Analyse en masse & file d’exceptions", "Bulk analysis & exception queue")}</h2><span class="tag">${esc(state.batch.source || "")}</span></div><p class="section-sub">${L("Chaque montant est affiché en monnaie locale et en USD. Les totaux multi-pays sont consolidés en USD.", "Each amount is shown in local currency and USD. Cross-country totals are consolidated in USD.")}</p>
    <div class="batch-toolbar"><input type="file" id="batchUpload" accept=".xlsx,.xls,.csv" hidden><label class="btn btn-dark" for="batchUpload">${L("Charger un autre fichier", "Upload another file")}</label><button class="btn" id="batchTemplate">${L("Modèle", "Template")}</button><button class="btn" id="batchExport">${L("Exporter tous les résultats", "Export all results")}</button><button class="btn" id="printBatch">${L("Imprimer le dashboard", "Print dashboard")}</button></div>
    ${monitoring.cohortCoverage < .7 ? `<div class="decision-caveat batch-quality"><strong>${L("Qualité des cohortes à surveiller", "Cohort quality requires attention")}</strong> — ${L(`seulement ${fmtPct(monitoring.cohortCoverage, 0)} des salariés disposent d'une cohorte exacte d'au moins ${CONFIG.minCohort} personnes. Les proxys restent visibles et les dossiers concernés sont orientés vers la revue humaine.`, `only ${fmtPct(monitoring.cohortCoverage, 0)} of employees have an exact cohort of at least ${CONFIG.minCohort} people. Proxy cohorts remain visible and affected cases are routed to human review.`)}</div>` : ""}
    <div class="kpi-grid batch-kpis"><div class="kpi"><div class="label">${L("Cas analysés", "Cases analysed")}</div><div class="value">${all.length}</div><div class="hint">${valid.length} ${L("valides", "valid")}</div></div><div class="kpi alert"><div class="label">${L("Exceptions Reward", "Reward exceptions")}</div><div class="value">${exceptions.length}</div><div class="hint">${fmtPct(exceptions.length / all.length, 0)}</div></div><div class="kpi"><div class="label">Auto-clear</div><div class="value">${all.length - exceptions.length}</div></div><div class="kpi"><div class="label">${L("Augmentation moyenne", "Average increase")}</div><div class="value">${fmtPct(avgInc)}</div></div><div class="kpi"><div class="label">${L("Coût incrémental global", "Global incremental cost")}</div><div class="value">${fmtUSD(totalCostUSD)}</div></div><div class="kpi warn"><div class="label">${L("Risque élevé / Equity", "High risk / Equity")}</div><div class="value">${highRisk} / ${equity}</div></div></div>
    <div class="cols-2"><div class="card"><h3><span class="accent">${L("Exceptions par scénario", "Exceptions by scenario")}</span></h3>${batchBars(all, "scenario")}</div><div class="card"><h3><span class="accent">${L("Exceptions par pays", "Exceptions by country")}</span></h3>${batchBars(all, "country")}</div></div>
    <div class="cols-2"><div class="card"><h3><span class="accent">${L("Exceptions par métier", "Exceptions by job family")}</span></h3>${batchBars(all, "family")}</div><div class="card"><h3><span class="accent">${L("Coût par pays : local + USD", "Cost by country: local + USD")}</span></h3><div class="table-wrap"><table class="data"><thead><tr><th>${L("Pays", "Country")}</th><th>${L("Cas", "Cases")}</th><th>${L("Coût local", "Local cost")}</th><th>USD</th></tr></thead><tbody>${countryRows}</tbody></table></div></div></div>
    <div class="card batch-queue"><div class="dashboard-head"><div><span class="eyebrow">${L("FILE REWARD", "REWARD QUEUE")}</span><h3>${state.batch.showAll ? L("Tous les dossiers", "All cases") : L("Exceptions uniquement", "Exceptions only")}</h3></div><button class="btn btn-small" id="batchToggle">${state.batch.showAll ? L("Voir seulement les exceptions", "Show exceptions only") : L("Voir tous les cas", "Show all cases")}</button></div><div class="table-wrap"><table class="data"><thead><tr><th>ID</th><th>${L("Pays", "Country")}</th><th>${L("Scénario", "Scenario")}</th><th>Grade</th><th>Job family</th><th>${L("Salaire actuel", "Current salary")}</th><th>${L("Proposition", "Proposal")}</th><th>%</th><th>${L("Risque", "Risk")}</th><th>${L("Décision", "Decision")}</th><th>${L("Motif", "Reason")}</th></tr></thead><tbody>${tableRows || `<tr><td colspan="11">${L("Aucune exception : tous les dossiers peuvent suivre la délégation standard.", "No exceptions: all cases can follow standard delegation.")}</td></tr>`}</tbody></table></div></div>`;
}

function viewModelGovernance() {
  const m = modelAnalytics(), p = m.payEquity, rc = m.retentionCalibration;
  const driftBadge = (s) => badgeFor(s === "stable" ? "Aligned" : s === "watch" ? "Monitor" : s === "high" ? "High" : "Unavailable");
  const riskRows = Object.entries(m.genderRisk).map(([g, v]) => `<tr><td>${esc(g)}</td><td class="num">${v.n}</td><td class="num">${v.average == null ? "—" : v.average.toFixed(1)}</td></tr>`).join("");
  return `<div class="section-title"><h2>${L("Gouvernance des moteurs analytiques", "Analytical model governance")}</h2><span class="tag">MODEL CONTROL</span></div><p class="section-sub">${L("Contrôles statistiques, minimums de cohorte, calibration, dérive et biais. Les données synthétiques servent uniquement à tester l’architecture.", "Statistical controls, minimum cohorts, calibration, drift and bias. Synthetic data is used only to test the architecture.")}</p>
    <div class="kpi-grid"><div class="kpi"><div class="label">${L("Minimum cohorte", "Minimum cohort")}</div><div class="value">${CONFIG.minCohort}</div><div class="hint">country + grade + job family</div></div><div class="kpi ${m.cohortCoverage < .7 ? "warn" : ""}"><div class="label">${L("Couverture cohortes", "Cohort coverage")}</div><div class="value">${fmtPct(m.cohortCoverage, 0)}</div><div class="hint">${m.covered}/${m.total}</div></div><div class="kpi"><div class="label">Salary PSI</div><div class="value">${m.salaryPsi == null ? "—" : m.salaryPsi.toFixed(3)}</div><div class="hint">${driftBadge(m.salaryDrift)}</div></div><div class="kpi"><div class="label">Retention PSI</div><div class="value">${m.riskPsi == null ? "—" : m.riskPsi.toFixed(3)}</div><div class="hint">${driftBadge(m.riskDrift)}</div></div></div>
    <div class="cols-2"><div class="model-card"><div class="model-card-head"><div><span class="eyebrow">PAY EQUITY</span><h3>${L("Régression multivariée contrôlée", "Controlled multivariate regression")}</h3></div>${badgeFor(p.status === "validated_sample" ? "Aligned" : "Review")}</div><p>${L("Le logarithme du salaire est contrôlé par grade, job family, pays, ancienneté et performance. Le coefficient genre est un signal d’audit, jamais une règle de décision individuelle.", "Log salary is controlled for grade, job family, country, tenure and performance. The gender coefficient is an audit signal, never an individual decision rule.")}</p><div class="model-metrics"><div><span>${L("Écart brut", "Raw gap")}</span><strong>${fmtPct(p.rawGap)}</strong></div><div><span>${L("Écart contrôlé", "Controlled gap")}</span><strong>${fmtPct(p.controlledGap)}</strong></div><div><span>IC 95%</span><strong>${fmtPct(p.ciLow)} – ${fmtPct(p.ciHigh)}</strong></div><div><span>R²</span><strong>${fmtPct(p.r2, 0)}</strong></div><div><span>n</span><strong>${p.n}</strong></div><div><span>${L("Variables", "Predictors")}</span><strong>${p.predictors}</strong></div></div><p class="model-note">Female n=${p.femaleN} · Male n=${p.maleN} · ${L("Contrôles", "Controls")}: ${(p.controls || []).join(", ")}</p></div>
      <div class="model-card"><div class="model-card-head"><div><span class="eyebrow">RETENTION</span><h3>${L("Calibration sur départs historiques", "Historical-exit calibration")}</h3></div>${badgeFor(rc.status === "calibrated" ? "Aligned" : "Review")}</div>${rc.status === "calibrated" ? `<p>${L("Le score est comparé aux départs observés et contrôlé par bandes de risque.", "Scores are compared with observed exits and checked by risk band.")}</p><div class="model-metrics"><div><span>n</span><strong>${rc.n}</strong></div><div><span>${L("Départs", "Exits")}</span><strong>${rc.positives}</strong></div><div><span>Brier score</span><strong>${rc.brier.toFixed(3)}</strong></div></div>` : `<div class="model-blocker"><strong>${L("Calibration non revendiquée", "Calibration not claimed")}</strong><p>${L("Le fichier actuel ne contient pas l’issue réelle de départ. Ajoutez la colonne", "The current file has no observed exit outcome. Add the column")} <code>${esc(rc.requiredField || "Left Within 12M (0/1)")}</code>. ${L("Tant qu’elle manque, le score reste un indicateur heuristique et chaque résultat l’indique.", "Until it is supplied, the score remains heuristic and every result says so.")}</p></div>`}<p class="model-note">${L("Statut", "Status")}: ${esc(rc.status)} · n=${rc.n}</p></div></div>
    <div class="cols-2"><div class="model-card"><div class="model-card-head"><div><span class="eyebrow">DRIFT</span><h3>${L("Contrôle de dérive", "Drift monitoring")}</h3></div></div><p>${L("Le Population Stability Index compare les salaires et scores chargés au baseline de la session. Seuils configurés : surveillance", "Population Stability Index compares loaded salary and risk distributions with the session baseline. Configured thresholds: watch")} ${CONFIG.driftWarn} · high ${CONFIG.driftHigh}.</p><dl class="result-list"><dt>Salary distribution</dt><dd>${m.salaryPsi == null ? "—" : m.salaryPsi.toFixed(3)} ${driftBadge(m.salaryDrift)}</dd><dt>Retention distribution</dt><dd>${m.riskPsi == null ? "—" : m.riskPsi.toFixed(3)} ${driftBadge(m.riskDrift)}</dd></dl></div><div class="model-card"><div class="model-card-head"><div><span class="eyebrow">BIAS</span><h3>${L("Contrôle de biais du score", "Score bias monitoring")}</h3></div></div><p>${L("Comparaison descriptive du score moyen par genre. Tout écart doit être investigué ; il ne prouve pas un biais causal.", "Descriptive comparison of average risk score by gender. Any gap requires investigation; it does not prove causal bias.")}</p><div class="table-wrap"><table class="data"><thead><tr><th>${L("Genre", "Gender")}</th><th>n</th><th>${L("Score moyen", "Average score")}</th></tr></thead><tbody>${riskRows}</tbody></table></div></div></div>`;
}

/* ---------- 1. Exec Dashboard (reporting amélioré) ---------- */
function viewExec() {
  const master = rows("Offer Recap Master");
  const total = master.length;
  const totalCost = master.reduce((s, o) => s + (num(o["Cost Impact (USD)"]) || 0), 0);
  const avgInc = total ? master.reduce((s, o) => s + (num(o["Increase %"]) || 0), 0) / total : 0;
  const high = master.filter((o) => o["Offer Priority"] === "High").length;
  const underpaid = master.filter((o) => String(o["Pay Equity Flag"] || "").toLowerCase().includes("underpay")).length;
  const belowMarket = master.filter((o) => String(o["Market Flag"] || "").toLowerCase().includes("below")).length;

  const kpis = [
    { label: "Cas d'offre actifs", value: fmtNum(total), hint: "Offer Recap Master" },
    { label: "Coût total (USD)", value: fmtUSD(totalCost), hint: "Impact annuel cumulé" },
    { label: "Augmentation moyenne", value: fmtPct(avgInc), hint: "Proposée par l'IA" },
    { label: "Haute priorité", value: fmtNum(high), hint: "Offer Priority = High", cls: "warn" },
    { label: "Flags pay equity", value: fmtNum(underpaid), hint: "Sous-paiement potentiel", cls: "alert" },
    { label: "Sous le marché", value: fmtNum(belowMarket), hint: "Market Flag = Below", cls: "warn" },
  ];

  const sub = state.reportTab;
  const subTabs = [["overview", "Vue d'ensemble"], ["analytics", "Analyses"], ["export", "Export"]];
  const subNav = `<div class="subnav">${subTabs.map(([id, label]) => `<button data-subtab="${id}" class="${sub === id ? "active" : ""}">${label}</button>`).join("")}</div>`;

  let body = "";

  if (sub === "overview") {
    const byReason = {};
    master.forEach((o) => {
      const k = o["Reason / Offer Type"] || "n/a";
      byReason[k] = byReason[k] || { cases: 0, cost: 0 };
      byReason[k].cases++;
      byReason[k].cost += num(o["Cost Impact (USD)"]) || 0;
    });
    const maxCost = Math.max(...Object.values(byReason).map((r) => r.cost), 1);
    const mixBars = Object.entries(byReason).sort((a, b) => b[1].cost - a[1].cost).map(([reason, r]) => `
      <div class="bar-row">
        <div>${esc(reason)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${(r.cost / maxCost * 100).toFixed(1)}%"></div></div>
        <div class="bar-val">${fmtUSD(r.cost)} · ${r.cases} cas</div>
      </div>`).join("");

    const seg = {};
    master.forEach((o) => { const k = o["Offer Priority"] || "n/a"; seg[k] = (seg[k] || 0) + 1; });
    const gov = {};
    master.forEach((o) => { const k = o["Governance Decision"] || "n/a"; gov[k] = (gov[k] || 0) + 1; });
    const maxSeg = Math.max(...Object.values(seg), 1);
    const segBars = Object.entries(seg).sort((a, b) => b[1] - a[1]).map(([k, v]) => `
      <div class="bar-row"><div>${esc(k)}</div>
        <div class="bar-track"><div class="bar-fill dark" style="width:${(v / maxSeg * 100).toFixed(1)}%"></div></div>
        <div class="bar-val">${v}</div></div>`).join("");
    const govRows = Object.entries(gov).map(([k, v]) => `<tr><td>${badgeFor(k)}</td><td class="num">${v}</td></tr>`).join("");

    body = `
      <div class="cols-2">
        <div class="card"><h3><span class="accent">Mix des offres par raison</span></h3>${mixBars}</div>
        <div class="card"><h3><span class="accent">Priorité &amp; gouvernance</span></h3>
          ${segBars}
          <div class="table-wrap" style="margin-top:12px"><table class="data">
            <thead><tr><th>Décision de gouvernance</th><th class="num">Cas</th></tr></thead>
            <tbody>${govRows}</tbody></table></div>
        </div>
      </div>`;
  }

  if (sub === "analytics") {
    /* Coût par pays */
    const byCountry = {};
    master.forEach((o) => {
      const k = o.Country || "n/a";
      byCountry[k] = byCountry[k] || { cost: 0, n: 0, inc: 0 };
      byCountry[k].cost += num(o["Cost Impact (USD)"]) || 0;
      byCountry[k].n++;
      byCountry[k].inc += num(o["Increase %"]) || 0;
    });
    const countryData = Object.entries(byCountry).map(([label, v]) => ({ label, value: Math.round(v.cost) })).sort((a, b) => b.value - a.value).slice(0, 12);

    /* Augmentation moyenne par raison */
    const byReason = {};
    master.forEach((o) => {
      const k = o["Reason / Offer Type"] || "n/a";
      byReason[k] = byReason[k] || { inc: 0, n: 0 };
      byReason[k].inc += num(o["Increase %"]) || 0;
      byReason[k].n++;
    });
    const reasonData = Object.entries(byReason).map(([label, v]) => ({ label, value: +(v.inc / v.n * 100).toFixed(1) })).sort((a, b) => b.value - a.value);

    /* Donut gouvernance */
    const gov = {};
    master.forEach((o) => { const k = o["Governance Decision"] || "n/a"; gov[k] = (gov[k] || 0) + 1; });
    const govColors = { "Recommend approval": "#1E8E3E", "Reward review required": "#F29900" };
    const donutData = Object.entries(gov).map(([label, value], i) => ({ label, value, color: govColors[label] || ["#FFCC00", "#1A1A1A", "#2C7BD9", "#D4261A"][i % 4] }));

    /* Scatter risque x augmentation */
    const points = master.filter((o) => num(o["Retention Risk Score"]) != null && num(o["Increase %"]) != null)
      .map((o) => ({ x: o["Retention Risk Score"], y: o["Increase %"] * 100, color: o["Retention Category"] === "High" ? "#D4261A" : o["Retention Category"] === "Medium" ? "#F29900" : "#1E8E3E" }));

    /* Position marché par famille */
    const fam = {};
    master.forEach((o) => {
      const k = o["Job Family"] || "n/a";
      fam[k] = fam[k] || { below: 0, aligned: 0 };
      if (String(o["Market Flag"]).toLowerCase().includes("below")) fam[k].below++;
      else fam[k].aligned++;
    });
    const famRows = Object.entries(fam).sort((a, b) => (b[1].below / (b[1].below + b[1].aligned)) - (a[1].below / (a[1].below + a[1].aligned)))
      .map(([label, v]) => { const t = v.below + v.aligned; return `<tr><td>${esc(label)}</td><td class="num">${t}</td><td class="num"><span class="badge warn">${v.below}</span></td><td class="num">${fmtPct(v.below / t, 0)}</td></tr>`; }).join("");

    body = `
      <div class="cols-2">
        <div class="card"><h3><span class="accent">Coût total par pays (top 12)</span></h3>
          ${chartCanvas("ch_country", 260)}</div>
        <div class="card"><h3><span class="accent">Augmentation moyenne par raison (%)</span></h3>
          ${chartCanvas("ch_reason", 260)}</div>
      </div>
      <div class="cols-2">
        <div class="card"><h3><span class="accent">Décisions de gouvernance</span></h3>
          ${chartCanvas("ch_gov", 240)}</div>
        <div class="card"><h3><span class="accent">Risque de rétention × augmentation proposée</span></h3>
          ${chartCanvas("ch_scatter", 240)}
          <p class="section-sub" style="margin:6px 0 0"><span class="badge ok">Low</span> <span class="badge warn">Medium</span> <span class="badge risk">High</span> — augmentation en %</p></div>
      </div>
      <div class="card"><h3><span class="accent">Exposition « sous le marché » par job family</span></h3>
        <div class="table-wrap"><table class="data">
          <thead><tr><th>Job family</th><th class="num">Cas</th><th class="num">Sous le marché</th><th class="num">% exposé</th></tr></thead>
          <tbody>${famRows}</tbody></table></div>
      </div>`;

    setTimeout(() => {
      drawBarChart("ch_country", countryData, { rotate: true, fmt: (v) => "$" + (v >= 1000 ? (v / 1000).toFixed(0) + "k" : v) });
      drawBarChart("ch_reason", reasonData, { rotate: true, fmt: (v) => v.toFixed(0) + "%" });
      drawDonut("ch_gov", donutData, { centerLabel: fmtNum(master.length) + " cas" });
      drawScatter("ch_scatter", points, { xLabel: "Score de risque rétention →", yLabel: "Augmentation %", fmtY: (v) => v.toFixed(0) + "%", fmtX: (v) => Math.round(v) });
    }, 0);
  }

  if (sub === "export") {
    const masterCols = (SHEET("Offer Recap Master").headers || []).map((h) => ({ key: h, label: h }));
    const reasonAgg = {};
    master.forEach((o) => {
      const k = o["Reason / Offer Type"] || "n/a";
      reasonAgg[k] = reasonAgg[k] || { "Reason / Offer Type": k, "Cas": 0, "Coût total (USD)": 0, "Augmentation moyenne %": 0 };
      reasonAgg[k]["Cas"]++;
      reasonAgg[k]["Coût total (USD)"] += num(o["Cost Impact (USD)"]) || 0;
      reasonAgg[k]["Augmentation moyenne %"] += num(o["Increase %"]) || 0;
    });
    Object.values(reasonAgg).forEach((r) => { r["Augmentation moyenne %"] = +(r["Augmentation moyenne %"] / r["Cas"]).toFixed(4); });

    const reports = [
      { id: "rep_master", label: "Offer Recap Master — toutes les lignes", file: "Offer_Recap_Master", objects: master, cols: masterCols },
      { id: "rep_reason", label: "Synthèse par raison d'offre", file: "Synthese_Raisons", objects: Object.values(reasonAgg), cols: [{ key: "Reason / Offer Type", label: "Raison" }, { key: "Cas", label: "Cas" }, { key: "Coût total (USD)", label: "Coût total (USD)" }, { key: "Augmentation moyenne %", label: "Augmentation moyenne %" }] },
      { id: "rep_priority", label: "Cas haute priorité", file: "High_Priority", objects: master.filter((o) => o["Offer Priority"] === "High"), cols: masterCols },
      { id: "rep_equity", label: "Flags pay equity (sous-paiement)", file: "Equity_Flags", objects: master.filter((o) => String(o["Pay Equity Flag"] || "").includes("underpay")), cols: masterCols },
      { id: "rep_market", label: "Cas sous le marché", file: "Below_Market", objects: master.filter((o) => String(o["Market Flag"] || "").includes("Below")), cols: masterCols },
      { id: "rep_retention", label: "Rétention High (Offer Recap)", file: "Retention_High", objects: master.filter((o) => o["Retention Category"] === "High"), cols: masterCols },
    ];

    body = `
      <div class="card"><h3><span class="accent">Rapports prêts à exporter (CSV)</span></h3>
        <div class="report-list">${reports.map((r) => `
          <div class="report-item">
            <div><strong>${esc(r.label)}</strong><br><span class="section-sub" style="margin:0">${r.objects.length} ligne(s)</span></div>
            <div>
              <button class="btn btn-small" data-report="${r.id}">Télécharger CSV</button>
              <button class="btn btn-small" data-report-preview="${r.id}">Aperçu</button>
            </div>
          </div>`).join("")}
        </div>
      </div>
      <div id="reportPreview"></div>`;

    setTimeout(() => {
      document.querySelectorAll("[data-report]").forEach((b) => b.addEventListener("click", () => {
        const r = reports.find((x) => x.id === b.dataset.report);
        if (r) downloadCSV(`MTN_${r.file}_${new Date().toISOString().slice(0, 10)}.csv`, toCSV(r.objects, r.cols));
      }));
      document.querySelectorAll("[data-report-preview]").forEach((b) => b.addEventListener("click", () => {
        const r = reports.find((x) => x.id === b.dataset.reportPreview);
        const pv = document.getElementById("reportPreview");
        if (r && pv) pv.innerHTML = `<div class="card"><h3><span class="accent">${esc(r.label)} — aperçu (25 premières lignes)</span></h3>${dataTable(r.objects.slice(0, 25), r.cols)}</div>`;
      }));
    }, 0);
  }

  return `
    <div class="section-title"><h2>${L("Dashboard exécutif", "Executive Dashboard")}</h2><span class="tag">MTN Group · Salary Offer Recap</span></div>
    <p class="section-sub">${L("Synthèse des cas d’offre, analyses et exports — données synthétiques chargées depuis Excel.", "Offer-case summary, analytics and exports — synthetic data loaded from Excel.")}</p>
    <div class="kpi-grid">${kpis.map((k) => `
      <div class="kpi ${k.cls || ""}"><div class="label">${esc(k.label)}</div><div class="value">${k.value}</div><div class="hint">${esc(k.hint)}</div></div>`).join("")}
    </div>
    ${subNav}
    ${body}`;
}

/* ---------- 2. Offer Decision Card ---------- */
function narrativeFor(o) {
  const name = o["Employee Name"], country = o.Country, fam = o["Job Family"];
  const inc = num(o["Increase %"]), cost = num(o["Cost Impact (USD)"]);
  const compa = num(o["Proposed Compa-Ratio"]);
  const market = o["Market Flag"], risk = o["Retention Category"], score = num(o["Retention Risk Score"]);
  const gov = o["Governance Decision"];
  const equity = o["Pay Equity Flag"];

  let reco;
  if (String(gov).toLowerCase().includes("recommend approval")) {
    reco = `Approuver l'offre : positionnement conforme (${clean(o["Position in Range"])}) et marché ${clean(market)}.`;
  } else if (String(risk) === "High" && String(market).toLowerCase().includes("below")) {
    reco = `Risque de rétention élevé combiné à un positionnement sous le marché : revue Reward recommandée avant décision — un ajustement ciblé réduit le risque de départ.`;
  } else if (String(equity).toLowerCase().includes("underpay")) {
    reco = `Écart d'équité interne détecté (${fmtPct(num(o["Equity Gap %"]))}) : combiner l'offre avec l'ajustement d'équité suggéré (${fmtPct(num(o["Suggested Equity Adj %"]))}).`;
  } else {
    reco = `Revue Reward requise conformément à la gouvernance (${clean(gov)}). Vérifier budget, équité interne et position marché avant approbation.`;
  }

  return `<strong>Recommandation IA — ${esc(o["Case ID"])}</strong><br>
    ${esc(name)} (${esc(fam)}, ${esc(country)}) : ${esc(o["Current Level"])} → ${esc(o["Proposed Level"])} · ${esc(o["Reason / Offer Type"])}.<br>
    Salaire ${fmtUSD(o["Current Salary (USD)"])} → ${fmtUSD(o["Proposed Salary (USD)"])} (${inc != null ? "+" + fmtPct(inc) : "—"}), coût ${fmtUSD(cost)}.
    Compa-ratio proposé ${fmtRatio(compa)} (${clean(o["Position in Range"])}), marché : ${clean(market)}.
    ${score != null ? `Rétention : ${clean(risk)} (score ${fmtNum(score)}).` : ""}
    ${reco}`;
}

function decisionSections(o) {
  return [
    ["Candidat & rôle", [
      ["Nom", o["Employee Name"]], ["ID employé", o["Emp ID"]], ["Pays", o.Country],
      ["Job family", o["Job Family"]], ["Performance", o["Perf Rating"]], ["Source", o["Candidate Source"]],
      ["Niveau actuel", o["Current Level"]], ["Niveau proposé", o["Proposed Level"]],
      ["Raison", o["Reason / Offer Type"]], ["Genre", o.Gender],
    ]],
    ["Offre salariale", [
      ["Salaire actuel (USD)", o["Current Salary (USD)"]], ["Salaire proposé (USD)", o["Proposed Salary (USD)"]],
      ["Augmentation %", o["Increase %"]], ["Coût impact (USD)", o["Cost Impact (USD)"]],
      ["Midpoint proposé (USD)", o["Proposed Midpoint (USD)"]], ["Compa-ratio proposé", o["Proposed Compa-Ratio"]],
      ["Position dans la grille", o["Position in Range"]],
    ]],
    ["Benchmarking & équité", [
      ["Flag marché", o["Market Flag"]], ["Flag pay equity", o["Pay Equity Flag"]],
      ["Écart équité %", o["Equity Gap %"]], ["Ajustement suggéré %", o["Suggested Equity Adj %"]],
    ]],
    ["Rétention & merit", [
      ["Score risque", o["Retention Risk Score"]], ["Catégorie", o["Retention Category"]],
      ["Compétences critiques", o["Critical Skills"]], ["Demande externe", o["Ext. Demand Index"]],
      ["Merit increase %", o["Merit Increase %"]], ["Segment priorité", o["Priority Segment"]],
    ]],
    ["Gouvernance", [
      ["Mandat d'approbation", o["Approval Mandate"]], ["Décision gouvernance", o["Governance Decision"]],
      ["Priorité offre", o["Offer Priority"]],
    ]],
  ];
}

function viewDecision() {
  const master = rows("Offer Recap Master");
  if (!master.length) return `<div class="card">Aucun cas — chargez le classeur Offer Recap.</div>`;
  if (!state.caseId || !master.some((o) => o["Case ID"] === state.caseId)) state.caseId = master[0]["Case ID"];
  const o = master.find((x) => x["Case ID"] === state.caseId);

  const kv = (pairs) => `<dl class="kv">${pairs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;

  return `
    <div class="section-title"><h2>Offer Decision Card</h2><span class="tag">${L("Fiche décisionnelle", "Decision record")}</span></div>
    <p class="section-sub">${L("Sélectionnez un cas : la fiche se met à jour automatiquement. Export CSV ou impression PDF disponibles.", "Select a case: the record updates automatically. CSV export and PDF printing are available.")}</p>
    <div class="decision-head">
      <label for="caseSelect"><strong>Cas :</strong></label>
      <select id="caseSelect">${master.map((m) => `<option value="${esc(m["Case ID"])}" ${m["Case ID"] === state.caseId ? "selected" : ""}>${esc(m["Case ID"])} — ${esc(m["Employee Name"])} (${esc(m.Country)})</option>`).join("")}</select>
      ${badgeFor(o["Offer Priority"] ? o["Offer Priority"] + " priority" : "")}
      ${badgeFor(o["Governance Decision"])}
      <button class="btn btn-small" id="exportCase">Exporter la fiche (CSV)</button>
      <button class="btn btn-small" id="printCase">Imprimer / PDF</button>
    </div>
    <div class="dc-grid" id="decisionCardBody">
      <div class="dc-block"><h4>Candidat &amp; rôle</h4>${kv([
        ["Nom", esc(o["Employee Name"])], ["ID employé", esc(o["Emp ID"])],
        ["Pays", esc(o.Country)], ["Job family", esc(o["Job Family"])],
        ["Performance", esc(o["Perf Rating"])], ["Source", esc(o["Candidate Source"])],
        ["Niveau actuel", esc(o["Current Level"])], ["Niveau proposé", esc(o["Proposed Level"])],
        ["Raison", esc(o["Reason / Offer Type"])], ["Genre", esc(o.Gender)],
      ])}</div>
      <div class="dc-block"><h4>Offre salariale</h4>${kv([
        ["Salaire actuel", fmtUSD(o["Current Salary (USD)"])], ["Salaire proposé", fmtUSD(o["Proposed Salary (USD)"])],
        ["Augmentation", fmtPct(num(o["Increase %"]))], ["Coût impact", fmtUSD(o["Cost Impact (USD)"])],
        ["Midpoint proposé", fmtUSD(o["Proposed Midpoint (USD)"])], ["Compa-ratio proposé", fmtRatio(num(o["Proposed Compa-Ratio"]))],
        ["Position dans la grille", badgeFor(o["Position in Range"])],
      ])}</div>
      <div class="dc-block"><h4>Benchmarking &amp; équité</h4>${kv([
        ["Flag marché", badgeFor(o["Market Flag"])], ["Flag pay equity", badgeFor(o["Pay Equity Flag"])],
        ["Écart équité", fmtPct(num(o["Equity Gap %"]))], ["Ajustement suggéré", fmtPct(num(o["Suggested Equity Adj %"]))],
      ])}</div>
      <div class="dc-block"><h4>Rétention &amp; contexte merit</h4>${kv([
        ["Score risque", o["Retention Risk Score"] != null ? fmtNum(o["Retention Risk Score"]) : "n/a"],
        ["Catégorie", badgeFor(o["Retention Category"])],
        ["Compétences critiques", fmtRatio(num(o["Critical Skills"]))], ["Demande externe", fmtRatio(num(o["Ext. Demand Index"]))],
        ["Merit increase", fmtPct(num(o["Merit Increase %"]))], ["Segment priorité", esc(clean(o["Priority Segment"]))],
      ])}</div>
      <div class="dc-block" style="grid-column:1/-1"><h4>Gouvernance</h4>${kv([
        ["Mandat d'approbation", esc(clean(o["Approval Mandate"]))], ["Décision gouvernance", badgeFor(o["Governance Decision"])],
      ])}</div>
    </div>
    <div class="narrative">${narrativeFor(o)}</div>`;
}

/* ---------- 3. Salary Proposal Agent ---------- */
const PROPOSAL_COLS = [
  { key: "Case ID", label: "Cas", link: "decision" },
  { key: "Employee ID", label: "Employé", link: "person" },
  { key: "Country", label: "Pays" },
  { key: "Current Level", label: "Niveau" },
  { key: "Proposed Level", label: "Niveau proposé" },
  { key: "Reason", label: "Raison" },
  { key: "Current Salary USD", label: "Salaire actuel", num: true, render: (v) => fmtUSD(v) },
  { key: "Proposed Salary USD", label: "Salaire proposé", num: true, render: (v) => fmtUSD(v) },
  { key: "Recommended Increase %", label: "Augm. %", num: true, render: (v) => fmtPct(v) },
  { key: "Cost Impact USD", label: "Coût", num: true, render: (v) => fmtUSD(v) },
  { key: "Internal Equity Flag", label: "Équité", render: (v) => badgeFor(v) },
  { key: "Market Flag", label: "Marché", render: (v) => badgeFor(v) },
  { key: "Retention Risk", label: "Rétention", render: (v) => badgeFor(v) },
  { key: "Governance Decision", label: "Gouvernance", render: (v) => badgeFor(v) },
  { key: "Approval Status", label: "Statut", render: (v) => badgeFor(v) },
];

function viewProposal() {
  const objects = rows("03_Salary_Proposal_Agent");
  const countries = uniq(objects.map((o) => o.Country));
  const filtered = sortObjects(applyFilters(objects, "proposal", ["Case ID", "Employee ID", "Reason", "Country"]), "proposal");

  return `
    <div class="section-title"><h2>Agent 1 — Salary Proposal</h2><span class="tag">${filtered.length} / ${objects.length} ${L("cas", "cases")}</span></div>
    <p class="section-sub">${L("Promotions, contre-offres, rétention et ajustements marché. Cliquez un en-tête pour trier ; double-cliquez une cellule pour la modifier.", "Promotions, counter-offers, retention and market adjustments. Click a header to sort; double-click a cell to edit it.")}</p>
    ${filterBar("proposal", { countries, exportFn: "proposal" })}
    ${dataTable(filtered, PROPOSAL_COLS, { tab: "proposal", editable: true, rowKey: "Case ID", sheetName: "03_Salary_Proposal_Agent" })}`;
}

/* ---------- 4. Benchmarking Agent ---------- */
const BENCH_COLS = [
  { key: "Benchmark ID", label: "ID" },
  { key: "Country", label: "Pays" },
  { key: "Job Family", label: "Famille" },
  { key: "Role/Level", label: "Niveau" },
  { key: "Market P25 USD", label: "P25", num: true, render: (v) => fmtUSD(v) },
  { key: "Market P50 USD", label: "P50", num: true, render: (v) => fmtUSD(v) },
  { key: "Market P75 USD", label: "P75", num: true, render: (v) => fmtUSD(v) },
  { key: "Internal Avg Salary USD", label: "Salaire interne moy.", num: true, render: (v) => fmtUSD(v) },
  { key: "Benchmark Gap vs P50", label: "Écart vs P50", num: true, render: (v) => {
      const n = num(v); if (n == null) return "—";
      const cls = n < -0.05 ? "risk" : n > 0.05 ? "ok" : "warn";
      return `<span class="badge ${cls}">${(n > 0 ? "+" : "") + fmtPct(n)}</span>`;
    } },
  { key: "Market Position", label: "Position", render: (v) => badgeFor(v) },
  { key: "Recommended Action", label: "Action recommandée", render: (v) => badgeFor(v) },
  { key: "Confidence Score", label: "Confiance", num: true, render: (v) => {
      const n = num(v); if (n == null) return "—";
      const cls = n >= 0.85 ? "ok" : n >= 0.7 ? "warn" : "risk";
      return `<span class="meter ${cls}"><span style="width:${(n * 100).toFixed(0)}%"></span></span> ${fmtPct(n, 0)}`;
    } },
];

function viewBenchmark() {
  const objects = rows("04_Salary_Benchmarking_Agent");
  const countries = uniq(objects.map((o) => o.Country));
  const families = uniq(objects.map((o) => o["Job Family"]));
  const filtered = sortObjects(applyFilters(objects, "benchmark", ["Benchmark ID", "Role/Level", "Country", "Job Family"]), "benchmark");

  return `
    <div class="section-title"><h2>Agent 2 — Salary Benchmarking</h2><span class="tag">${filtered.length} / ${objects.length} benchmarks</span></div>
    <p class="section-sub">${L("P25/P50/P75 comparés aux salaires internes, avec pays, inflation, rareté et taux de change.", "P25/P50/P75 compared with internal salaries, including country, inflation, scarcity and FX.")}</p>
    ${filterBar("benchmark", { countries, families, exportFn: "benchmark" })}
    ${dataTable(filtered, BENCH_COLS, { tab: "benchmark", editable: true, rowKey: "Benchmark ID", sheetName: "04_Salary_Benchmarking_Agent" })}`;
}

/* ---------- 5. Increase Planning ---------- */
const PLAN_COLS = [
  { key: "Cycle ID", label: "Cycle" },
  { key: "Employee ID", label: "Employé", link: "person" },
  { key: "Country", label: "Pays" },
  { key: "Level", label: "Niveau" },
  { key: "Performance Rating", label: "Perf.", render: (v) => badgeFor(v) },
  { key: "Current Salary USD", label: "Salaire actuel", num: true, render: (v) => fmtUSD(v) },
  { key: "Compa Ratio", label: "Compa", num: true, render: (v) => {
      const n = num(v); if (n == null) return "—";
      return n < CONFIG.targetCompa ? `<span class="badge warn">${fmtRatio(n)}</span>` : fmtRatio(n);
    } },
  { key: "AI Proposed Increase %", label: "IA %", num: true, render: (v) => fmtPct(v) },
  { key: "Manager Override %", label: "Override mgr %", num: true, render: (v) => v == null ? "—" : fmtPct(v) },
  { key: "Final Increase %", label: "Finale %", num: true, render: (v) => fmtPct(v) },
  { key: "Increment Cost USD", label: "Coût", num: true, render: (v) => fmtUSD(v) },
  { key: "Budget Utilization", label: "Utilisation budget", num: true, render: (v) => {
      const n = num(v); if (n == null) return "—";
      const cls = n > 1.02 ? "risk" : n > 0.9 ? "warn" : "ok";
      return `<span class="meter ${cls}"><span style="width:${Math.min(n * 100, 100).toFixed(0)}%"></span></span> ${fmtPct(n, 0)}`;
    } },
  { key: "Priority Segment", label: "Segment", render: (v) => badgeFor(v) },
  { key: "AI Governance Flag", label: "Gouvernance", render: (v) => badgeFor(v) },
];

function viewPlanning() {
  const objects = rows("05_Salary_Increase_Planning");
  const countries = uniq(objects.map((o) => o.Country));
  const filtered = sortObjects(applyFilters(objects, "planning", ["Cycle ID", "Employee ID", "Country", "Level"]), "planning");

  const totalPool = filtered.reduce((s, o) => s + (num(o["Budget Pool USD"]) || 0), 0);
  const totalCost = filtered.reduce((s, o) => s + (num(o["Increment Cost USD"]) || 0), 0);

  return `
    <div class="section-title"><h2>Agent 3 — Salary Increase Planning</h2><span class="tag">Cycle MERIT2026</span></div>
    <p class="section-sub">${L("Allocation du budget merit selon performance, compa-ratio, équité et rétention.", "Merit-budget allocation based on performance, compa-ratio, equity and retention.")} ${L("Seuil compa", "Compa threshold")}: <strong>${fmtPct(CONFIG.targetCompa, 0)}</strong>.</p>
    <div class="kpi-grid">
      <div class="kpi"><div class="label">Pool budget (filtré)</div><div class="value">${fmtUSD(totalPool)}</div></div>
      <div class="kpi"><div class="label">Coût incréments</div><div class="value">${fmtUSD(totalCost)}</div></div>
      <div class="kpi"><div class="label">Utilisation</div><div class="value">${totalPool ? fmtPct(totalCost / totalPool, 0) : "—"}</div></div>
    </div>
    ${filterBar("planning", { countries, exportFn: "planning" })}
    ${dataTable(filtered, PLAN_COLS, { tab: "planning", editable: true, rowKey: "Cycle ID", sheetName: "05_Salary_Increase_Planning" })}`;
}

/* ---------- 6. Pay Equity ---------- */
const EQUITY_COLS = [
  { key: "Equity Review ID", label: "ID" },
  { key: "Employee ID", label: "Employé", link: "person" },
  { key: "Country", label: "Pays" },
  { key: "Job Family", label: "Famille" },
  { key: "Level", label: "Niveau" },
  { key: "Gender", label: "Genre" },
  { key: "Current Salary USD", label: "Salaire", num: true, render: (v) => fmtUSD(v) },
  { key: "Peer Median USD", label: "Médiane pairs", num: true, render: (v) => fmtUSD(v) },
  { key: "Gender Peer Gap", label: "Écart pairs", num: true, render: (v) => {
      const n = num(v); if (n == null) return "—";
      const cls = Math.abs(n) > CONFIG.equityGap ? "risk" : "ok";
      return `<span class="badge ${cls}">${(n > 0 ? "+" : "") + fmtPct(n)}</span>`;
    } },
  { key: "Pay Equity Flag", label: "Flag", render: (v) => badgeFor(v) },
  { key: "Suggested Adjustment %", label: "Ajust. %", num: true, render: (v) => fmtPct(v) },
  { key: "Suggested Adjustment USD", label: "Ajust. USD", num: true, render: (v) => fmtUSD(v) },
  { key: "Risk Severity", label: "Sévérité", render: (v) => badgeFor(v) },
  { key: "Status", label: "Statut", render: (v) => badgeFor(v) },
];

function viewEquity() {
  const objects = rows("06_Pay_Equity_Agent");
  const countries = uniq(objects.map((o) => o.Country));
  const filtered = sortObjects(applyFilters(objects, "equity", ["Equity Review ID", "Employee ID", "Country", "Job Family"]), "equity");
  const flagged = objects.filter((o) => Math.abs(num(o["Gender Peer Gap"]) || 0) > CONFIG.equityGap).length;

  return `
    <div class="section-title"><h2>Agent 4 — Pay Equity &amp; Fair Pay</h2><span class="tag">${flagged} ${L("écarts", "gaps")} &gt; ${fmtPct(CONFIG.equityGap, 0)}</span></div>
    <p class="section-sub">${L("Détection des écarts, compression salariale et inéquités internes. Complétée par la régression contrôlée dans Gouvernance modèles.", "Gap, pay-compression and internal-equity detection. Complemented by controlled regression in Model Governance.")} <strong>${fmtPct(CONFIG.equityGap, 0)}</strong>.</p>
    ${filterBar("equity", { countries, exportFn: "equity" })}
    ${dataTable(filtered, EQUITY_COLS, { tab: "equity", editable: true, rowKey: "Equity Review ID", sheetName: "06_Pay_Equity_Agent" })}`;
}

/* ---------- 7. Retention Risk ---------- */
const catOf = (score) => score == null ? "n/a" : score >= CONFIG.retentionHigh ? "High" : score >= CONFIG.retentionMedium ? "Medium" : "Low";

const RETENTION_COLS = [
  { key: "Risk ID", label: "ID" },
  { key: "Employee ID", label: "Employé", link: "person" },
  { key: "Country", label: "Pays" },
  { key: "Level", label: "Niveau" },
  { key: "Job Family", label: "Famille" },
  { key: "Performance Rating", label: "Perf.", render: (v) => badgeFor(v) },
  { key: "Compa Ratio", label: "Compa", num: true, render: (v) => fmtRatio(v) },
  { key: "Critical Skills Score", label: "Comp. critiques", num: true, render: (v) => fmtRatio(v) },
  { key: "External Demand Index", label: "Demande ext.", num: true, render: (v) => fmtRatio(v) },
  { key: "Retention Risk Score", label: "Score risque", num: true, render: (v) => {
      const n = num(v); if (n == null) return "—";
      const cat = catOf(n);
      const cls = cat === "High" ? "risk" : cat === "Medium" ? "warn" : "ok";
      return `<span class="meter ${cls}"><span style="width:${Math.min(n, 100)}%"></span></span> ${fmtNum(n)}`;
    } },
  { key: "Risk Category", label: "Catégorie", render: (v, o) => badgeFor(catOf(num(o["Retention Risk Score"]))) },
  { key: "Pay Action", label: "Action salariale" },
  { key: "Suggested Retention Budget", label: "Budget rétention", num: true, render: (v) => fmtUSD(v) },
  { key: "Review Frequency", label: "Revue", render: (v) => badgeFor(v) },
];

function viewRetention() {
  const objects = rows("07_Retention_Risk_Agent");
  const countries = uniq(objects.map((o) => o.Country));
  const filtered = sortObjects(applyFilters(objects, "retention", ["Risk ID", "Employee ID", "Country", "Job Family"]), "retention");

  const high = objects.filter((o) => catOf(num(o["Retention Risk Score"])) === "High").length;
  const med = objects.filter((o) => catOf(num(o["Retention Risk Score"])) === "Medium").length;
  const budget = objects.reduce((s, o) => s + (num(o["Suggested Retention Budget"]) || 0), 0);

  return `
    <div class="section-title"><h2>Agent 5 — Retention Risk &amp; Flight Risk</h2><span class="tag">${high} High · ${med} Medium</span></div>
    <p class="section-sub">Prédiction des départs liés à la rémunération. Seuils configurables : High ≥ ${CONFIG.retentionHigh}, Medium ≥ ${CONFIG.retentionMedium}.</p>
    <div class="kpi-grid">
      <div class="kpi alert"><div class="label">Risque élevé</div><div class="value">${high}</div></div>
      <div class="kpi warn"><div class="label">Risque moyen</div><div class="value">${med}</div></div>
      <div class="kpi"><div class="label">Budget rétention suggéré</div><div class="value">${fmtUSD(budget)}</div></div>
    </div>
    ${filterBar("retention", { countries, exportFn: "retention" })}
    ${dataTable(filtered, RETENTION_COLS, { tab: "retention", editable: true, rowKey: "Risk ID", sheetName: "07_Retention_Risk_Agent" })}`;
}

/* ---------- Rendu Markdown (réponses OpenAI) ----------
   Le texte est échappé AVANT toute transformation : tout le balisage produit
   vient de ce moteur, jamais du contenu renvoyé par le modèle. */

function mdInline(s) {
  const codes = [];
  let t = String(s).replace(/`([^`]+)`/g, (m, c) => { codes.push(c); return "%%MDC" + (codes.length - 1) + "%%"; });
  t = t
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[^\w*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return t.replace(/%%MDC(\d+)%%/g, (m, n) => `<code>${codes[+n]}</code>`);
}

function mdToHtml(src) {
  if (src == null || src === "") return "";
  let text = String(src).replace(/\r\n?/g, "\n");

  // Blocs de code mis de côté avant échappement
  const fences = [];
  text = text.replace(/```[ \t]*[\w-]*\n?([\s\S]*?)```/g, (m, code) => {
    fences.push(code.replace(/\n+$/, ""));
    return "%%MDF" + (fences.length - 1) + "%%";
  });

  text = esc(text);

  const lines = text.split("\n");
  const out = [];
  const stack = [];
  const closeAll = () => {
    while (stack.length) { const f = stack.pop(); out.push(`</${f.tag}>`); if (f.nested) out.push("</li>"); }
  };
  const isBlock = (l) => !l.trim() || /^(#{1,6})\s/.test(l) || /^\s*([-*+]|\d+[.)])\s/.test(l)
    || /^\s*\|/.test(l) || /^%%MDF\d+%%$/.test(l) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l);
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    const fm = line.match(/^%%MDF(\d+)%%$/);
    if (fm) { closeAll(); out.push(`<pre><code>${esc(fences[+fm[1]])}</code></pre>`); i++; continue; }

    if (!line.trim()) {
      // Liste "lache" : une ligne vide entre deux puces ne termine pas la liste,
      // sinon une numerotation 1. / 2. / 3. repartirait a 1 a chaque item.
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const listContinues = stack.length && j < lines.length && /^\s*([-*+]|\d+[.)])\s/.test(lines[j]);
      if (!listContinues) closeAll();
      i++; continue;
    }

    // Tableau : ligne d'en-tête suivie d'une ligne de séparation
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      closeAll();
      const cells = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const body = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { body.push(cells(lines[i])); i++; }
      out.push(`<div class="table-wrap"><table class="data"><thead><tr>${head.map((h) => `<th>${mdInline(h)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${mdInline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { closeAll(); const lv = Math.min(h[1].length + 2, 6); out.push(`<h${lv}>${mdInline(h[2].trim())}</h${lv}>`); i++; continue; }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { closeAll(); out.push("<hr>"); i++; continue; }

    const bq = line.match(/^\s*&gt;\s?(.*)$/);
    if (bq) { closeAll(); out.push(`<blockquote>${mdInline(bq[1])}</blockquote>`); i++; continue; }

    // Listes, imbriquées par indentation (2 espaces = un niveau)
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      const depth = Math.floor(li[1].replace(/\t/g, "  ").length / 2) + 1;
      const tag = /\d/.test(li[2]) ? "ol" : "ul";
      const pop = () => { const f = stack.pop(); out.push(`</${f.tag}>`); if (f.nested) out.push("</li>"); };
      while (stack.length > depth) pop();
      if (stack.length === depth && stack[stack.length - 1].tag !== tag) pop();
      while (stack.length < depth) {
        const nested = stack.length > 0;
        // La sous-liste appartient au <li> precedent : on rouvre celui-ci.
        if (nested && out.length && out[out.length - 1].endsWith("</li>")) {
          out[out.length - 1] = out[out.length - 1].slice(0, -5);
        }
        out.push(`<${tag}>`); stack.push({ tag, nested });
      }
      out.push(`<li>${mdInline(li[3].trim())}</li>`);
      i++; continue;
    }

    // Paragraphe : lignes consécutives regroupées
    closeAll();
    const buf = [];
    while (i < lines.length && !isBlock(lines[i])) { buf.push(lines[i].trim()); i++; }
    out.push(`<p>${mdInline(buf.join("<br>"))}</p>`);
  }
  closeAll();
  return out.join("");
}

/* ---------- 8. Reward Copilot ---------- */

/* ===== Moteur NLP léger ===== */
/* Entités connues collectées depuis les données */
const ENT = { countries: [], families: [], levels: ["General Manager", "Senior Manager", "Executive", "Manager", "Specialist"], names: [], ids: [] };

function buildEntities() {
  const emp = rows("02_Employee_Master");
  const bench = rows("04_Salary_Benchmarking_Agent");
  const cc = rows("01_Country_Config");
  const set = (a) => [...new Set(a.filter(Boolean))];
  ENT.countries = set([...emp.map((e) => e.Country), ...cc.map((c) => c.Country)]);
  ENT.families = set([...emp.map((e) => e["Job Family"]), ...bench.map((b) => b["Job Family"])]);
  ENT.names = set(emp.map((e) => e["Employee Name"]));
  ENT.ids = set([...emp.map((e) => e["Employee ID"]), ...rows("Offer Recap Master").map((o) => o["Case ID"])]);
  // alias pays (fréquents)
  ENT.countryAliases = {};
  ENT.countries.forEach((c) => { ENT.countryAliases[c.toLowerCase()] = c; });
  Object.assign(ENT.countryAliases, { "cote d'ivoire": "Cote dIvoire", "ivory coast": "Cote dIvoire", "south africa": "South Africa", "south-africa": "South Africa" });
}

function extractEntities(query) {
  if (!ENT.countries.length) buildEntities();
  const out = { country: null, family: null, level: null, name: null, id: null, pct: null, intent: null };
  const q = query.toLowerCase();

  // pourcentage X% ou X pourcent / compa X%
  let m = q.match(/(\d{2,3})\s*(?:%|percent|pour ?cent)/);
  if (m) out.pct = parseInt(m[1], 10) / 100;

  // ID / cas / nom
  for (const id of ENT.ids) if (q.includes(id.toLowerCase())) { out.id = id; break; }
  if (!out.id) {
    for (const n of ENT.names) {
      const nl = n.toLowerCase();
      if (nl.length > 3 && q.includes(nl)) { out.name = n; break; }
    }
  }
  // pays (alias exact en priorité)
  for (const [alias, canon] of Object.entries(ENT.countryAliases)) {
    if (q.includes(alias)) { out.country = canon; break; }
  }
  // famille
  for (const f of ENT.families) if (f && q.includes(f.toLowerCase())) { out.family = f; break; }
  // niveau
  for (const L of ENT.levels) if (new RegExp("\\b" + L.toLowerCase() + "\\b").test(q)) { out.level = L; break; }

  /* Intention */
  const I = (pats) => pats.some((p) => p.test(q));
  if (out.id || out.name) out.intent = "person";
  else if (I([/\bcost|budget|combien|how much|co[uû]t|couter|coûte|requir/])) {
    if (I([/compa|midpoint|ratio|below|sous/])) out.intent = "budget_compa";
    else out.intent = "cost_generic";
  }
  else if (I([/hire|hiring|recruit|range|fourchette|salaire pour|salary for|promotion (salary|range)|recommend.*salary/])
        && !I([/retention|flight|départ/])) out.intent = "hiring_range";
  else if (I([/retention|flight|départ|attrition|risque|risk|critical employ|employ[éé]s critiques/])) out.intent = "retention";
  else if (I([/equity|équité|peer median|médiane|underpaid|sous.?pai|10% below/])) out.intent = "equity";
  else if (I([/below market|sous le march|under market|compa/]) && out.pct == null && out.intent == null) out.intent = "below_market";
  else if (I([/promotion|promo\b|recommend.*prom/]) && !/[0-9]/.test(q)) out.intent = "promotion";
  else if (I([/merit|budget pool|increase (planning|cycle)/])) out.intent = "planning";
  else out.intent = "overview";
  return out;
}

function entityChips(ent) {
  const chips = [];
  if (ent.intent) chips.push(`<span class="badge mtn">Intention : ${esc(ent.intent)}</span>`);
  if (ent.country) chips.push(`<span class="badge neutral">Pays : ${esc(ent.country)}</span>`);
  if (ent.family) chips.push(`<span class="badge neutral">Famille : ${esc(ent.family)}</span>`);
  if (ent.level) chips.push(`<span class="badge neutral">Niveau : ${esc(ent.level)}</span>`);
  if (ent.pct != null) chips.push(`<span class="badge info">Seuil : ${fmtPct(ent.pct, 0)}</span>`);
  if (ent.name) chips.push(`<span class="badge warn">Employé : ${esc(ent.name)}</span>`);
  if (ent.id) chips.push(`<span class="badge warn">ID : ${esc(ent.id)}</span>`);
  return chips.length ? `<div class="nlp-chips">${chips.join("")}</div>` : "";
}

/* Réponse NLP locale (déterministe, fondée sur les entités) */
function copilotNLP(q) {
  const ent = extractEntities(q);
  const chips = entityChips(ent);
  const employees = rows("02_Employee_Master");
  const bench = rows("04_Salary_Benchmarking_Agent");
  const retention = rows("07_Retention_Risk_Agent");
  const equity = rows("06_Pay_Equity_Agent");
  const master = rows("Offer Recap Master");

  let body = "";
  const ql = q.toLowerCase();
  const active = state.decisionResult;
  if (state.batch.results.length && /(?:batch|masse|exceptions?|queue|file reward|500 cas|bulk)/i.test(ql) && /(?:batch|masse|queue|file reward|500 cas|bulk)/i.test(ql)) {
    const all = state.batch.results, exceptions = all.filter((x) => x.exception), valid = all.filter((x) => x.result);
    const topCountries = {};
    exceptions.forEach((x) => { const k = x.input.country || "n/a"; topCountries[k] = (topCountries[k] || 0) + 1; });
    body = `<strong>${L("Analyse en masse", "Bulk analysis")}</strong> : ${all.length} ${L("cas", "cases")}, ${exceptions.length} exceptions (${fmtPct(exceptions.length / all.length, 0)}), ${all.length - exceptions.length} auto-clear.<br>
      ${L("Augmentation moyenne", "Average increase")}: ${fmtPct(avg(valid.map((x) => x.result.increase)))}. ${L("Pays les plus exposés", "Most exposed countries")}: ${Object.entries(topCountries).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${esc(k)} (${v})`).join(" · ") || "—"}.<br>
      ${L("Ouvrez Analyse en masse pour la file détaillée et les exports.", "Open Bulk Analysis for the detailed queue and exports.")}<div class="agent-meta">${L("Contexte batch actif", "Active batch context")}: ${esc(state.batch.source || "")}</div>`;
    return chips + body;
  }
  if (active && /(?:ce cas|this case|pourquoi|why|exception|recommandation courante|current recommendation|benchmark pays|country benchmark|benchmark m[eé]tier|job benchmark|arbitrage)/i.test(ql)) {
    const conflicts = active.orchestration.conflicts.map((x) => { const t = conflictText(x); return `<li><strong>${esc(t.explanation)}</strong> ${esc(t.arbitration)}</li>`; }).join("");
    body = `<strong>${L("Analyse du cas courant", "Current-case analysis")}</strong> — ${esc(scenarioLabel(active.input.scenario))}, ${esc(active.input.country)}, ${esc(active.input.grade)} / ${esc(active.input.family)}.<br>
      ${L("Salaire", "Salary")}: ${fmtMoney(active.input.salary, active.country.currency)} (${fmtUSD(active.salaryUSD)} USD) → <strong>${fmtMoney(active.proposedLCY, active.country.currency)} (${fmtUSD(active.targetUSD)} USD)</strong>, +${fmtPct(active.increase)}.<br>
      ${L("Benchmark pays", "Country benchmark")}: ${fmtDual(active.comparisons.country.marketMedian, active.country)} · ${L("benchmark métier", "job benchmark")}: ${fmtDual(active.comparisons.job.marketMedian, active.country)} · P50: ${fmtDual(active.p50, active.country)}.<br>
      ${L("Garde-fou scénario", "Scenario guardrail")}: ${fmtPct(active.policyCap, 0)}${active.capApplied ? ` · ${L("besoin théorique", "theoretical need")} ${fmtDual(active.idealTargetUSD, active.country)} · ${L("reliquat à phaser", "residual to phase")} ${fmtDual(active.residualGapUSD, active.country)}` : ""}.<br>
      ${L("Décision orchestrateur", "Orchestrator decision")}: ${badgeFor(active.orchestration.decision === "auto_clear" ? "Aligned" : "Review")} ${esc(orchestrationExplanation(active))}
      ${conflicts ? `<ul>${conflicts}</ul>` : ""}<div class="agent-meta">${L("Réponse fondée sur le cas actif et les sorties structurées des cinq agents.", "Answer grounded in the active case and the five agents' structured outputs.")}</div>`;
    return chips + body;
  }
  if (state.batch.results.length && /(?:batch|masse|exceptions?|queue|file reward|500 cas|bulk)/i.test(ql)) {
    const all = state.batch.results, exceptions = all.filter((x) => x.exception), valid = all.filter((x) => x.result);
    const topCountries = {};
    exceptions.forEach((x) => { const k = x.input.country || "n/a"; topCountries[k] = (topCountries[k] || 0) + 1; });
    body = `<strong>${L("Analyse en masse", "Bulk analysis")}</strong> : ${all.length} ${L("cas", "cases")}, ${exceptions.length} exceptions (${fmtPct(exceptions.length / all.length, 0)}), ${all.length - exceptions.length} auto-clear.<br>
      ${L("Augmentation moyenne", "Average increase")}: ${fmtPct(avg(valid.map((x) => x.result.increase)))}. ${L("Pays les plus exposés", "Most exposed countries")}: ${Object.entries(topCountries).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${esc(k)} (${v})`).join(" · ") || "—"}.<br>
      ${L("Ouvrez Analyse en masse pour la file détaillée et les exports.", "Open Bulk Analysis for the detailed queue and exports.")}<div class="agent-meta">${L("Contexte batch actif", "Active batch context")}: ${esc(state.batch.source || "")}</div>`;
    return chips + body;
  }

  switch (ent.intent) {
    case "person": {
      const emp = employees.find((e) => e["Employee ID"] === ent.id || e["Employee Name"] === ent.name);
      const caseRow = master.find((o) => o["Case ID"] === ent.id);
      if (caseRow) body = narrativeFor(caseRow) + `<div class="agent-meta">Fiche complète dans « Decision Card ».</div>`;
      else if (emp) {
        const off = master.filter((o) => o["Emp ID"] === emp["Employee ID"]);
        const eq = equity.filter((e) => e["Employee ID"] === emp["Employee ID"]);
        const rt = retention.filter((r) => r["Employee ID"] === emp["Employee ID"]);
        body = `<strong>${esc(emp["Employee Name"])}</strong> (${esc(emp["Employee ID"])}) — ${esc(emp["Role Title"])}, ${esc(emp.Country)}.<br>
          Niveau ${esc(emp["Grade/Level"])} · ${esc(emp["Job Family"])} · embauche ${fmtDate(emp["Hire Date"])}.<br>
          Salaire ${fmtUSD(emp["Current Salary USD"])} · compa-ratio ${fmtRatio(num(emp["Compa Ratio"]))} (${badgeFor(emp["Position in Range"])}).<br>
          ${off.length ? `Offres : ${off.map((o) => o["Case ID"]).join(", ")}.` : "Aucune offre active."}
          ${eq.length ? `<br>Pay equity : ${badgeFor(eq[0]["Pay Equity Flag"])} (écart ${fmtPct(num(eq[0]["Gender Peer Gap"]))}).` : ""}
          ${rt.length ? `<br>Rétention : ${badgeFor(rt[0]["Risk Category"])} (score ${fmtNum(rt[0]["Retention Risk Score"])}).` : ""}`;
      } else body = `<span class="badge warn">Employé/cas introuvable</span> Vérifiez l'ID ou ouvrez la Fiche Personne.`;
      break;
    }

    case "budget_compa": {
      const target = ent.pct ?? 0.90;
      const pool = ent.country ? employees.filter((e) => e.Country === ent.country) : employees;
      let cost = 0, count = 0; const byC = {};
      pool.forEach((e) => {
        const sal = num(e["Current Salary USD"]), mid = num(e["Range Mid USD"]);
        if (sal != null && mid != null && sal < target * mid) { const d = target * mid - sal; cost += d; count++; byC[e.Country] = (byC[e.Country] || 0) + d; }
      });
      const rowsHtml = Object.entries(byC).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<tr><td>${esc(c)}</td><td class="num">${fmtUSD(v)}</td></tr>`).join("");
      body = `Pour amener <strong>${ent.country ? "les employés de " + esc(ent.country) : "tous les employés"}</strong> à <strong>${fmtPct(target, 0)} de compa-ratio</strong> : <strong>${fmtUSD(cost)}</strong> pour <strong>${count} employés</strong> sous la cible.
        ${ent.country ? "" : `<div class="table-wrap" style="margin-top:8px"><table class="data"><thead><tr><th>Pays</th><th class="num">Coût</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`}
        <span class="badge warn">Gouvernance : validation Finance requise.</span>`;
      break;
    }

    case "hiring_range":
    case "promotion": {
      let hits = bench.filter((b) => (!ent.country || b.Country === ent.country) && (!ent.family || b["Job Family"] === ent.family) && (!ent.level || b["Role/Level"] === ent.level));
      if (!hits.length) hits = bench.filter((b) => !ent.country || b.Country === ent.country).slice(0, 4);
      else hits = hits.slice(0, 6);
      const rowsHtml = hits.map((b) => `<tr><td>${esc(b.Country)}</td><td>${esc(b["Job Family"])}</td><td>${esc(b["Role/Level"])}</td><td class="num">${fmtUSD(b["AI Recommended Range Min U"])}</td><td class="num">${fmtUSD(b["AI Recommended Range Mid U"])}</td><td class="num">${fmtUSD(b["AI Recommended Range Max U"])}</td><td>${badgeFor(b["Recommended Action"])}</td></tr>`).join("");
      body = `Fourchette marché recommandée${ent.country ? " — <strong>" + esc(ent.country) + "</strong>" : ""}${ent.family ? " · " + esc(ent.family) : ""}${ent.level ? " · " + esc(ent.level) : ""} :
        <div class="table-wrap" style="margin-top:8px"><table class="data"><thead><tr><th>Pays</th><th>Famille</th><th>Niveau</th><th class="num">Min IA</th><th class="num">Mid IA</th><th class="num">Max IA</th><th>Action</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
        <span class="badge warn">Gouvernance : rester dans la fourchette approuvée sauf exception validée.</span>`;
      break;
    }

    case "retention": {
      const pool = ent.country ? retention.filter((r) => r.Country === ent.country) : retention;
      const top = pool.slice().sort((a, b) => (num(b["Retention Risk Score"]) || 0) - (num(a["Retention Risk Score"]) || 0)).slice(0, 6);
      const rowsHtml = top.map((r) => `<tr><td>${esc(r["Employee ID"])}</td><td>${esc(r.Country)}</td><td>${esc(r.Level)}</td><td class="num">${fmtNum(r["Retention Risk Score"])}</td><td>${badgeFor(r["Risk Category"])}</td><td>${esc(clean(r["Pay Action"]))}</td></tr>`).join("");
      body = `Top des risques de rétention${ent.country ? " — " + esc(ent.country) : ""} :
        <div class="table-wrap" style="margin-top:8px"><table class="data"><thead><tr><th>Employé</th><th>Pays</th><th>Niveau</th><th class="num">Score</th><th>Catégorie</th><th>Action</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
        <span class="badge warn">Gouvernance : paiements de rétention = business case + approbations.</span>`;
      break;
    }

    case "equity": {
      const pool = ent.country ? equity.filter((e) => e.Country === ent.country) : equity;
      const thr = ent.pct ?? 0.10;
      const flagged = pool.filter((e) => Math.abs(num(e["Gender Peer Gap"]) || 0) > thr).slice(0, 8);
      const rowsHtml = flagged.map((e) => `<tr><td>${esc(e["Employee ID"])}</td><td>${esc(e.Country)}</td><td>${esc(e["Job Family"])}</td><td>${esc(e.Gender)}</td><td class="num"><span class="badge risk">${(num(e["Gender Peer Gap"]) > 0 ? "+" : "") + fmtPct(num(e["Gender Peer Gap"]))}</span></td><td>${badgeFor(e["Pay Equity Flag"])}</td><td class="num">${fmtUSD(e["Suggested Adjustment USD"])}</td></tr>`).join("");
      body = `Employés à plus de <strong>${fmtPct(thr, 0)}</strong> d'écart vs médiane des pairs${ent.country ? " — " + esc(ent.country) : ""} (${flagged.length} flag) :
        <div class="table-wrap" style="margin-top:8px"><table class="data"><thead><tr><th>Employé</th><th>Pays</th><th>Famille</th><th>Genre</th><th class="num">Écart</th><th>Flag</th><th class="num">Ajust. USD</th></tr></thead><tbody>${rowsHtml || "<tr><td colspan='7'>Aucun au-dessus du seuil</td></tr>"}</tbody></table></div>
        <span class="badge warn">Gouvernance : les constats pay equity requièrent validation avant action.</span>`;
      break;
    }

    case "below_market": {
      const pool = ent.country ? employees.filter((e) => e.Country === ent.country) : employees;
      const below = pool.filter((e) => (num(e["Compa Ratio"]) || 1) < (ent.pct ?? CONFIG.targetCompa)).sort((a, b) => num(a["Compa Ratio"]) - num(b["Compa Ratio"])).slice(0, 8);
      const rowsHtml = below.map((e) => `<tr><td>${esc(e["Employee ID"])}</td><td>${esc(e["Employee Name"])}</td><td>${esc(e["Role Title"])}</td><td class="num">${fmtRatio(num(e["Compa Ratio"]))}</td><td class="num">${fmtUSD(e["Current Salary USD"])}</td></tr>`).join("");
      body = `Employés sous ${fmtPct(ent.pct ?? CONFIG.targetCompa, 0)} de compa-ratio${ent.country ? " — " + esc(ent.country) : ""} (${below.length} affichés, max 8) :
        <div class="table-wrap" style="margin-top:8px"><table class="data"><thead><tr><th>ID</th><th>Nom</th><th>Rôle</th><th class="num">Compa</th><th class="num">Salaire</th></tr></thead><tbody>${rowsHtml || "<tr><td colspan='5'>Aucun</td></tr>"}</tbody></table></div>`;
      break;
    }

    case "planning": {
      body = `Cycle MERIT2026 : IA propose l'allocation par performance, compa-ratio et équité. Consultez « Increase Planning » pour le tableau complet (filtres + export CSV). Seuil compa configuré : ${fmtPct(CONFIG.targetCompa, 0)}.`;
      break;
    }

    default: {
      const gov = master.reduce((acc, o) => { const k = o["Governance Decision"] || "n/a"; acc[k] = (acc[k] || 0) + 1; return acc; }, {});
      const govs = Object.entries(gov).map(([k, v]) => `${badgeFor(k)} ${v}`).join(" · ");
      body = `Portefeuille : <strong>${master.length} cas</strong>, coût ${fmtUSD(master.reduce((s, o) => s + (num(o["Cost Impact (USD)"]) || 0), 0))}, augmentation moyenne ${fmtPct(master.reduce((s, o) => s + (num(o["Increase %"]) || 0), 0) / (master.length || 1))}.<br>Gouvernance : ${govs}.<br>
        Je comprends : budget compa, fourchettes/promotion, rétention, pay equity, below-market, profil employé/cas. Précisez pays, famille, niveau, ID ou % pour affiner.`;
    }
  }

  return chips + body;
}

/* ==== Fin moteur NLP ==== */

function copilotAnswer(q) {
  return copilotNLP(q);
}

function viewCopilot() {
  const qa = rows("08_Reward_BP_Copilot_QA");
  const cards = qa.map((c) => `
    <div class="qa-card clickable" data-prompt="${esc(c["User Prompt"])}" title="Cliquer pour poser cette question">
      <div class="meta">
        <span class="badge mtn">${esc(c["Prompt ID"])}</span>
        <span class="badge info">${esc(c["User Persona"])}</span>
        <span class="badge neutral">${esc(c.Country)}</span>
        ${String(c["Escalation Required"]).startsWith("Yes") ? `<span class="badge warn">Escalade : ${esc(c["Escalation Required"])}</span>` : `<span class="badge ok">Sans escalade</span>`}
      </div>
      <div class="prompt">« ${esc(c["User Prompt"])} »</div>
      <div class="expected"><strong>Réponse attendue :</strong> ${esc(c["Expected AI Answer"])}</div>
      <div class="expected"><strong>Règle de gouvernance :</strong> ${esc(c["Governance Rule Applied"])}</div>
    </div>`).join("");

  const thread = state.chat.length
    ? state.chat.map((m) => m.role === "user"
        ? `<div class="msg msg-user"><div class="msg-who">Vous</div><div class="msg-body">${esc(m.text)}</div></div>`
        : `<div class="msg msg-bot"><div class="msg-who">Copilot</div><div class="msg-body">${m.html}</div></div>`).join("")
    : `<div class="chat-empty">${L("Posez une question : le Copilot connaît le cas actif, les analyses batch et les sorties des cinq agents. Vous pouvez enchaîner : « pourquoi ce cas est une exception ? », « compare-le au Ghana », « détaille le benchmark métier ».", "Ask a question: the Copilot knows the active case, batch analysis and all five agent outputs. You can follow up with: ‘why is this case an exception?’, ‘compare it with Ghana’, or ‘detail the job benchmark’. ")}</div>`;

  const contextRibbon = `<div class="copilot-context"><strong>${L("Contexte connecté", "Connected context")}</strong>${state.decisionResult ? `<span>${L("Cas actif", "Active case")}: ${esc(state.decisionResult.input.country)} · ${esc(state.decisionResult.input.family)} · ${fmtMoney(state.decisionResult.proposedLCY, state.decisionResult.country.currency)} / ${fmtUSD(state.decisionResult.targetUSD)}</span>` : ""}${state.batch.results.length ? `<span>Batch: ${state.batch.results.length} · ${state.batch.results.filter((x) => x.exception).length} exceptions</span>` : ""}<span>${L("Gouvernance modèles incluse", "Model governance included")}</span></div>`;

  return `
    <div class="section-title"><h2>Reward Business Partner Copilot</h2><span class="tag">${state.agent.useAI ? "OpenAI · " + esc(state.agent.model) : L("Mode local", "Local mode")}</span></div>
    <p class="section-sub">${L("Chatbot contextuel : cas courant, batch, exceptions, benchmarks pays/métier, agents et gouvernance modèles. Sans API, bascule automatique sur le moteur local.", "Context-aware chatbot: active case, batch, exceptions, country/job benchmarks, agents and model governance. It automatically falls back to the local engine without the API.")}</p>
    ${contextRibbon}
    <div class="chat-head">
      <span class="chat-count">${state.chat.length ? Math.ceil(state.chat.length / 2) + " " + L("échange(s)", "exchange(s)") : L("Nouvelle conversation", "New conversation")}</span>
      <button class="btn btn-small" id="resetChat" ${state.chat.length ? "" : "disabled"}>${L("Effacer la conversation", "Clear conversation")}</button>
    </div>
    <div class="chat-thread" id="chatThread">${thread}</div>
    <div class="copilot-ask">
      <input id="copilotInput" type="text" placeholder="${L("Ex. : Pourquoi le cas courant est-il une exception ?", "E.g. Why is the current case an exception?")}">
      <button class="btn btn-dark" id="copilotBtn">${L("Envoyer", "Send")}</button>
      <button class="btn" id="agentSettingsBtn" title="${L("Paramètres de l’agent", "Agent settings")}">${L("Paramètres", "Settings")}</button>
    </div>
    <div class="agent-settings" id="agentSettings" style="display:none">
      <div class="config-panel">
        <h3><span class="accent">Paramètres de l'agent</span></h3>
        <label>Modèle OpenAI</label>
        <select data-agent="model">${["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1", "gpt-3.5-turbo"].map((m) => `<option value="${m}" ${state.agent.model === m ? "selected" : ""}>${m}</option>`).join("")}</select>
        <label>Température (0–2)</label>
        <input type="number" min="0" max="2" step="0.1" data-agent="temperature" value="${state.agent.temperature}">
        <label>Tokens max (réponse)</label>
        <input type="number" min="100" max="4000" step="100" data-agent="maxTokens" value="${state.agent.maxTokens}">
        <label>Utiliser OpenAI (sinon moteur local)</label>
        <select data-agent="useAI"><option value="true" ${state.agent.useAI ? "selected" : ""}>Oui</option><option value="false" ${!state.agent.useAI ? "selected" : ""}>Non</option></select>
        <label>Instructions additionnelles (prompt système)</label>
        <input type="text" data-agent="systemAppend" value="${esc(state.agent.systemAppend)}" placeholder="Ex. : réponds toujours avec un tableau">
        <div class="config-actions">
          <button class="btn btn-dark" id="saveAgent">Enregistrer</button>
          <button class="btn" id="resetAgent">Réinitialiser</button>
        </div>
        <p class="section-sub" style="margin-top:8px">La clé OPENAI_API_KEY est lue côté serveur (env Vercel) — jamais exposée au navigateur.</p>
      </div>
    </div>
    <h3 style="margin:18px 0 10px">Scénarios types (dataset Q&amp;A) <span class="section-sub" style="font-size:.75rem">— cliquez une carte pour lancer la question</span></h3>
    <div class="qa-grid">${cards}</div>`;
}

/* ---------- 9. Employee Master ---------- */
const EMP_COLS = [
  { key: "Employee ID", label: "ID", link: "person" },
  { key: "Employee Name", label: "Nom" },
  { key: "Country", label: "Pays" },
  { key: "Job Family", label: "Famille" },
  { key: "Role Title", label: "Rôle" },
  { key: "Grade/Level", label: "Niveau" },
  { key: "Gender", label: "Genre" },
  { key: "Hire Date", label: "Embauche", render: (v) => fmtDate(v) },
  { key: "Performance Rating", label: "Perf.", render: (v) => badgeFor(v) },
  { key: "Current Base Salary LCY", label: "Salaire LCY", num: true, render: (v) => fmtNum(v) },
  { key: "Currency", label: "Ccy" },
  { key: "Current Salary USD", label: "Salaire USD", num: true, render: (v) => fmtUSD(v) },
  { key: "Range Mid USD", label: "Mid USD", num: true, render: (v) => fmtUSD(v) },
  { key: "Compa Ratio", label: "Compa", num: true, render: (v) => {
      const n = num(v); if (n == null) return "—";
      return n < CONFIG.targetCompa ? `<span class="badge warn">${fmtRatio(n)}</span>` : `<span class="badge ok">${fmtRatio(n)}</span>`;
    } },
  { key: "Position in Range", label: "Position", render: (v) => badgeFor(v) },
];

function viewEmployees() {
  const objects = rows("02_Employee_Master");
  const countries = uniq(objects.map((o) => o.Country));
  const families = uniq(objects.map((o) => o["Job Family"]));
  const filtered = sortObjects(applyFilters(objects, "employees", ["Employee ID", "Employee Name", "Role Title", "Country"]), "employees");

  return `
    <div class="section-title"><h2>Employee Master</h2><span class="tag">${filtered.length} / ${objects.length} employés</span></div>
    <p class="section-sub">Données employés synthétiques multi-pays (18 marchés). Compa-ratio sous la cible (${fmtPct(CONFIG.targetCompa, 0)}) surligné. Double-clic sur l'ID pour ouvrir la fiche personne.</p>
    ${filterBar("employees", { countries, families, exportFn: "employees" })}
    ${dataTable(filtered, EMP_COLS, { tab: "employees", editable: true, rowKey: "Employee ID", sheetName: "02_Employee_Master" })}`;
}

/* ---------- 10. Fiche Personne (360°) ---------- */
function personSections(emp, offers, equity, retention, planning) {
  const sections = [];
  if (emp) sections.push(["Profil", [
    ["ID", emp["Employee ID"]], ["Nom", emp["Employee Name"]], ["Pays", emp.Country],
    ["Job family", emp["Job Family"]], ["Rôle", emp["Role Title"]], ["Niveau", emp["Grade/Level"]],
    ["Genre", emp.Gender], ["Embauche", fmtDate(emp["Hire Date"])], ["Performance", emp["Performance Rating"]],
    ["Salaire (LCY)", emp["Current Base Salary LCY"]], ["Devise", emp.Currency],
    ["Salaire USD", emp["Current Salary USD"]], ["Mid USD", emp["Range Mid USD"]],
    ["Compa-ratio", emp["Compa Ratio"]], ["Position", emp["Position in Range"]],
  ]]);
  offers.forEach((o) => sections.push([`Offre ${o["Case ID"]}`, decisionSections(o).flatMap(([, pairs]) => pairs)]));
  equity.forEach((e) => sections.push([`Pay equity ${e["Equity Review ID"]}`, [
    ["Écart pairs", e["Gender Peer Gap"]], ["Flag", e["Pay Equity Flag"]],
    ["Ajustement %", e["Suggested Adjustment %"]], ["Ajustement USD", e["Suggested Adjustment USD"]],
    ["Sévérité", e["Risk Severity"]], ["Statut", e.Status],
  ]]));
  retention.forEach((r) => sections.push([`Rétention ${r["Risk ID"]}`, [
    ["Score risque", r["Retention Risk Score"]], ["Catégorie", r["Risk Category"]],
    ["Action salariale", r["Pay Action"]], ["Action non-salariale", r["Non-Pay Action"]],
    ["Budget rétention", r["Suggested Retention Budget"]], ["Fréquence revue", r["Review Frequency"]],
  ]]));
  planning.forEach((p) => sections.push([`Merit ${p["Cycle ID"]}`, [
    ["IA %", p["AI Proposed Increase %"]], ["Finale %", p["Final Increase %"]],
    ["Coût incrément", p["Increment Cost USD"]], ["Segment", p["Priority Segment"]],
    ["Gouvernance", p["AI Governance Flag"]],
  ]]));
  return sections;
}

function viewPerson() {
  const employees = rows("02_Employee_Master");
  if (!employees.length) return `<div class="card">Aucun employé — chargez le classeur de templates.</div>`;
  if (!state.empId || !employees.some((e) => e["Employee ID"] === state.empId)) state.empId = employees[0]["Employee ID"];
  const emp = employees.find((e) => e["Employee ID"] === state.empId);

  const offers = rows("Offer Recap Master").filter((o) => o["Emp ID"] === state.empId);
  const equity = rows("06_Pay_Equity_Agent").filter((e) => e["Employee ID"] === state.empId);
  const retention = rows("07_Retention_Risk_Agent").filter((r) => r["Employee ID"] === state.empId);
  const planning = rows("05_Salary_Increase_Planning").filter((p) => p["Employee ID"] === state.empId);

  const kv = (pairs) => `<dl class="kv">${pairs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;

  const blocks = [];
  blocks.push(`<div class="dc-block"><h4>Profil</h4>${kv([
    ["Nom", esc(emp["Employee Name"])], ["Pays", esc(emp.Country)],
    ["Job family", esc(emp["Job Family"])], ["Rôle", esc(emp["Role Title"])],
    ["Niveau", esc(emp["Grade/Level"])], ["Genre", esc(emp.Gender)],
    ["Embauche", fmtDate(emp["Hire Date"])], ["Performance", badgeFor(emp["Performance Rating"])],
    ["Salaire", `${fmtNum(emp["Current Base Salary LCY"])} ${esc(emp.Currency)}`],
    ["Salaire USD", fmtUSD(emp["Current Salary USD"])],
    ["Compa-ratio", num(emp["Compa Ratio"]) < CONFIG.targetCompa ? `<span class="badge warn">${fmtRatio(num(emp["Compa Ratio"]))}</span>` : `<span class="badge ok">${fmtRatio(num(emp["Compa Ratio"]))}</span>`],
    ["Position", badgeFor(emp["Position in Range"])],
  ])}</div>`);

  offers.forEach((o) => blocks.push(`<div class="dc-block"><h4>Offre ${esc(o["Case ID"])} — ${esc(o["Reason / Offer Type"])}</h4>${kv([
    ["De", `${esc(o["Current Level"])} → ${esc(o["Proposed Level"])}`],
    ["Salaire", `${fmtUSD(o["Current Salary (USD)"])} → ${fmtUSD(o["Proposed Salary (USD)"])}`],
    ["Augmentation", fmtPct(num(o["Increase %"]))], ["Coût", fmtUSD(o["Cost Impact (USD)"])],
    ["Marché", badgeFor(o["Market Flag"])], ["Gouvernance", badgeFor(o["Governance Decision"])],
  ])}</div>`));

  equity.forEach((e) => blocks.push(`<div class="dc-block"><h4>Pay equity ${esc(e["Equity Review ID"])}</h4>${kv([
    ["Écart pairs", fmtPct(num(e["Gender Peer Gap"]))], ["Flag", badgeFor(e["Pay Equity Flag"])],
    ["Ajustement", `${fmtPct(num(e["Suggested Adjustment %"]))} · ${fmtUSD(e["Suggested Adjustment USD"])}`],
    ["Sévérité", badgeFor(e["Risk Severity"])], ["Statut", badgeFor(e.Status)],
  ])}</div>`));

  retention.forEach((r) => blocks.push(`<div class="dc-block"><h4>Rétention ${esc(r["Risk ID"])}</h4>${kv([
    ["Score", fmtNum(r["Retention Risk Score"])], ["Catégorie", badgeFor(catOf(num(r["Retention Risk Score"])))],
    ["Action salariale", esc(clean(r["Pay Action"]))], ["Budget", fmtUSD(r["Suggested Retention Budget"])],
    ["Revue", badgeFor(r["Review Frequency"])],
  ])}</div>`));

  planning.forEach((p) => blocks.push(`<div class="dc-block"><h4>Merit ${esc(p["Cycle ID"])}</h4>${kv([
    ["IA %", fmtPct(num(p["AI Proposed Increase %"]))], ["Finale %", fmtPct(num(p["Final Increase %"]))],
    ["Coût", fmtUSD(p["Increment Cost USD"])], ["Segment", badgeFor(p["Priority Segment"])],
  ])}</div>`));

  return `
    <div class="section-title"><h2>Fiche Personne — vue 360°</h2><span class="tag">${esc(emp["Employee Name"])}</span></div>
    <p class="section-sub">Toutes les données d'un employé : profil, offres, équité, rétention, merit. Export CSV ou impression PDF.</p>
    <div class="decision-head">
      <label for="empSelect"><strong>Employé :</strong></label>
      <select id="empSelect">${employees.map((e) => `<option value="${esc(e["Employee ID"])}" ${e["Employee ID"] === state.empId ? "selected" : ""}>${esc(e["Employee ID"])} — ${esc(e["Employee Name"])} (${esc(e.Country)})</option>`).join("")}</select>
      <button class="btn btn-small" id="exportPerson">Exporter la fiche (CSV)</button>
      <button class="btn btn-small" id="printPerson">Imprimer / PDF</button>
    </div>
    <div class="dc-grid" id="personCardBody">${blocks.join("")}</div>`;
}

/* ---------- 11. Configuration ---------- */
function viewConfig() {
  const objects = rows("01_Country_Config");

  const countryRows = objects.map((c) => {
    const code = c["Market Code"];
    const ov = CONFIG.countries[code] || {};
    const val = (k, base) => ov[k] != null ? ov[k] : base;
    return `<tr>
      <td><strong>${esc(c.Country)}</strong></td><td>${esc(code)}</td><td>${esc(c.Currency)}</td>
      <td class="num"><input type="number" step="any" data-cfg-country="${esc(code)}" data-k="fx" value="${val("fx", c["FX to USD"])}" style="width:80px"></td>
      <td class="num"><input type="number" step="0.005" data-cfg-country="${esc(code)}" data-k="inflation" value="${val("inflation", c["Synthetic Inflation"])}" style="width:70px"></td>
      <td class="num"><input type="number" step="0.005" data-cfg-country="${esc(code)}" data-k="budget" value="${val("budget", c["Salary Increase Budget"])}" style="width:70px"></td>
      <td class="num"><input type="number" step="0.005" data-cfg-country="${esc(code)}" data-k="premium" value="${val("premium", c["Market Premium"])}" style="width:70px"></td>
      <td class="num"><input type="number" step="0.01" data-cfg-country="${esc(code)}" data-k="riskWeight" value="${val("riskWeight", num(c["AI Risk Weight"])?.toFixed(2))}" style="width:70px"></td>
    </tr>`;
  }).join("");

  const nEdits = countEdits();

  return `
    <div class="section-title"><h2>Configuration</h2><span class="tag">Éléments configurables</span></div>
    <p class="section-sub">Paramètres pilotant les calculs des agents. Sauvegarde locale (navigateur) — les vues se recalculent immédiatement.</p>
    <div class="config-grid">
      <div>
        <div class="config-panel">
          <h3><span class="accent">Seuils globaux</span></h3>
          <label>Compa-ratio cible (0–1)</label>
          <input type="number" step="0.01" min="0" max="1.5" data-cfg="targetCompa" value="${CONFIG.targetCompa}">
          <label>Seuil écart pay equity (0–1)</label>
          <input type="number" step="0.01" min="0" max="1" data-cfg="equityGap" value="${CONFIG.equityGap}">
          <label>Score rétention — seuil High</label>
          <input type="number" step="1" min="0" max="100" data-cfg="retentionHigh" value="${CONFIG.retentionHigh}">
          <label>Score rétention — seuil Medium</label>
          <input type="number" step="1" min="0" max="100" data-cfg="retentionMedium" value="${CONFIG.retentionMedium}">
          <label>Minimum d'effectif par cohorte</label>
          <input type="number" step="1" min="2" max="50" data-cfg="minCohort" value="${CONFIG.minCohort}">
          <label>PSI — seuil surveillance dérive</label>
          <input type="number" step="0.01" min="0" max="1" data-cfg="driftWarn" value="${CONFIG.driftWarn}">
          <label>PSI — seuil dérive élevée</label>
          <input type="number" step="0.01" min="0" max="2" data-cfg="driftHigh" value="${CONFIG.driftHigh}">
          <h3 style="margin-top:18px"><span class="accent">Plafonds standards par scénario</span></h3>
          <p style="font-size:.72rem;color:var(--mtn-gray-4)">Plafonds de recommandation applicables avant exception. Merit utilise directement le budget du pays.</p>
          ${Object.entries(CONFIG.scenarioCaps).map(([scenario, value]) => `<label>${esc(scenario)}</label><input type="number" step="0.01" min="0" max="1" data-cfg-scenario="${esc(scenario)}" value="${value}">`).join("")}
          <div class="config-actions">
            <button class="btn btn-dark" id="saveConfig">Enregistrer</button>
            <button class="btn" id="resetConfig">Réinitialiser</button>
          </div>
        </div>
        <div class="config-panel" style="margin-top:16px">
          <h3><span class="accent">Modifications de données</span></h3>
          <p style="font-size:.8rem;color:var(--mtn-gray-4)">${nEdits} cellule(s) modifiée(s) en double-clic dans les tableaux (persistées dans le navigateur).</p>
          <div class="config-actions">
            <button class="btn" id="resetEdits" ${nEdits ? "" : "disabled"}>Tout réinitialiser</button>
          </div>
        </div>
      </div>
      <div class="card">
        <h3><span class="accent">Configuration pays (01_Country_Config)</span></h3>
        <div class="table-wrap"><table class="data">
          <thead><tr><th>Pays</th><th>Code</th><th>Ccy</th><th class="num">FX→USD</th><th class="num">Inflation</th><th class="num">Budget %</th><th class="num">Prime marché</th><th class="num">Poids risque IA</th></tr></thead>
          <tbody>${countryRows}</tbody>
        </table></div>
        <p class="section-sub" style="margin-top:10px">Modifiez les valeurs puis « Enregistrer ». Ces paramètres alimentent les agents (benchmarking, planning, rétention).</p>
      </div>
    </div>`;
}

/* ---------- 12. Data Dictionary ---------- */
function viewDict() {
  const sheet = SHEET("10_Data_Dictionary");
  const objects = rowsAsObjects(sheet);
  const cols = sheet.headers.map((h) => ({ key: h, label: h }));
  return `
    <div class="section-title"><h2>Data Dictionary</h2><span class="tag">Gouvernance des données</span></div>
    <p class="section-sub">Définitions, types, sensibilité vie privée et usage IA des champs.</p>
    ${dataTable(objects, cols)}`;
}

/* ---------- 13. Sources & gouvernance ---------- */
function viewSources() {
  const src = rows("11_Source_Notes");
  const readme = SHEET("00_ReadMe");
  const guide = SHEET("Guide");
  const cols = [
    { key: "Topic", label: "Sujet" },
    { key: "Source / Reference", label: "Source" },
    { key: "How Used", label: "Utilisation" },
    { key: "Data Status", label: "Statut", render: (v) => badgeFor(v) },
    { key: "Notes", label: "Notes" },
  ];
  const rawBlock = (title, lines) => lines && lines.length ? `
    <div class="card"><h3><span class="accent">${esc(title)}</span></h3>
      <div class="raw-lines">${lines.map((l) => `<p>${esc(l)}</p>`).join("")}</div></div>` : "";
  return `
    <div class="section-title"><h2>Sources &amp; gouvernance</h2><span class="tag">Transparence</span></div>
    <div class="card"><h3><span class="accent">Références</span></h3>${dataTable(src, cols)}</div>
    ${rawBlock("ReadMe — mode d'emploi du classeur", readme && readme.lines)}
    ${rawBlock("Guide — Offer Recap", guide && guide.lines)}`;
}

/* ==================================================================
   EXPORTS (tables)
   ================================================================== */
function currentFiltered(tab) {
  switch (tab) {
    case "proposal": {
      const o = rows("03_Salary_Proposal_Agent");
      return { objects: sortObjects(applyFilters(o, "proposal", ["Case ID", "Employee ID", "Reason", "Country"]), "proposal"), cols: PROPOSAL_COLS, name: "Salary_Proposal" };
    }
    case "benchmark": {
      const o = rows("04_Salary_Benchmarking_Agent");
      return { objects: sortObjects(applyFilters(o, "benchmark", ["Benchmark ID", "Role/Level", "Country", "Job Family"]), "benchmark"), cols: BENCH_COLS, name: "Benchmarking" };
    }
    case "planning": {
      const o = rows("05_Salary_Increase_Planning");
      return { objects: sortObjects(applyFilters(o, "planning", ["Cycle ID", "Employee ID", "Country", "Level"]), "planning"), cols: PLAN_COLS, name: "Increase_Planning" };
    }
    case "equity": {
      const o = rows("06_Pay_Equity_Agent");
      return { objects: sortObjects(applyFilters(o, "equity", ["Equity Review ID", "Employee ID", "Country", "Job Family"]), "equity"), cols: EQUITY_COLS, name: "Pay_Equity" };
    }
    case "retention": {
      const o = rows("07_Retention_Risk_Agent");
      return { objects: sortObjects(applyFilters(o, "retention", ["Risk ID", "Employee ID", "Country", "Job Family"]), "retention"), cols: RETENTION_COLS, name: "Retention_Risk" };
    }
    case "employees": {
      const o = rows("02_Employee_Master");
      return { objects: sortObjects(applyFilters(o, "employees", ["Employee ID", "Employee Name", "Role Title", "Country"]), "employees"), cols: EMP_COLS, name: "Employee_Master" };
    }
  }
  return null;
}

/* ==================================================================
   NAVIGATION & RENDU
   ================================================================== */
const TABS = [
  { id: "advisor", label: "Nouvelle décision", labelEn: "New Salary Decision", view: viewAdvisor },
  { id: "batch", label: "Analyse en masse", labelEn: "Bulk Analysis", view: viewBatch },
  { id: "model", label: "Gouvernance modèles", labelEn: "Model Governance", view: viewModelGovernance },
  { id: "exec", label: "Dashboard exécutif", labelEn: "Executive Dashboard", view: viewExec },
  { id: "decision", label: "Fiche décision", labelEn: "Decision Card", view: viewDecision },
  { id: "person", label: "Fiche Personne", labelEn: "Person Profile", view: viewPerson },
  { id: "proposal", label: "Salary Proposal", view: viewProposal },
  { id: "benchmark", label: "Benchmarking", view: viewBenchmark },
  { id: "planning", label: "Increase Planning", view: viewPlanning },
  { id: "equity", label: "Pay Equity", view: viewEquity },
  { id: "retention", label: "Retention Risk", view: viewRetention },
  { id: "copilot", label: "Reward Copilot", view: viewCopilot },
  { id: "employees", label: "Employee Master", view: viewEmployees },
  { id: "config", label: "Configuration", labelEn: "Settings", view: viewConfig },
  { id: "dict", label: "Data Dictionary", view: viewDict },
  { id: "sources", label: "Sources", labelEn: "Sources", view: viewSources },
];

function renderNav() {
  document.getElementById("mainNav").innerHTML = TABS.map((t) =>
    `<button data-tab="${t.id}" class="${t.id === state.tab ? "active" : ""}">${esc(state.locale === "en" ? (t.labelEn || t.label) : t.label)}</button>`).join("");
}

function render() {
  if (document.documentElement) document.documentElement.lang = state.locale;
  renderNav();
  const tab = TABS.find((t) => t.id === state.tab) || TABS[0];
  const view = document.getElementById("view");
  try {
    view.innerHTML = tab.view();
  } catch (e) {
    view.innerHTML = `<div class="card"><h3>Erreur de rendu</h3><p>${esc(e.message)}</p></div>`;
    console.error(e);
  }
  attachHandlers(tab.id);
  document.getElementById("dataSource").textContent = (DATA.sources || []).join(" + ");
  document.getElementById("generatedAt").textContent = DATA.generatedAt ? `${L("Données générées le", "Data generated on")} ${DATA.generatedAt}` : "";
  const langBtn = document.getElementById("langToggle");
  if (langBtn) {
    langBtn.textContent = state.locale === "fr" ? "EN" : "FR";
    if (langBtn.setAttribute) langBtn.setAttribute("aria-label", state.locale === "fr" ? "Switch language to English — EN" : "Changer la langue vers le français — FR");
  }
  const uploadLabel = document.getElementById("xlsxUploadLabel");
  if (uploadLabel) uploadLabel.textContent = L("Charger un Excel", "Upload Excel");
  const footer = document.querySelector ? document.querySelector(".footer p") : null;
  if (footer) footer.innerHTML = L("<strong>Note de gouvernance :</strong> toutes les données sont synthétiques (entraînement / évaluation). Aucune donnée réelle d'employé MTN. Données chargées depuis Excel ou import direct dans le navigateur.", "<strong>Governance note:</strong> all data is synthetic (training / evaluation). No real MTN employee data. Data is loaded from Excel or imported directly in the browser.");
}

function attachHandlers(tabId) {
  const languageToggle = document.getElementById("langToggle");
  if (languageToggle) languageToggle.onclick = () => {
    state.locale = state.locale === "fr" ? "en" : "fr";
    try { localStorage.setItem("mtnRewardLocale", state.locale); } catch (_) {}
    render();
  };
  document.querySelectorAll("#mainNav button").forEach((b) =>
    b.addEventListener("click", () => { state.tab = b.dataset.tab; render(); }));

  const view = document.getElementById("view");

  // Assistant de décision : un seul formulaire orchestre les cinq analyses.
  const advisorForm = document.getElementById("advisorForm");
  const readAdvisorForm = () => {
    const fd = new FormData(advisorForm);
    return {
      country: fd.get("country"), candidateType: fd.get("candidateType") || "Internal",
      scenario: fd.get("scenario") || "Merit Increase", salary: fd.get("salary"), grade: fd.get("grade"), family: fd.get("family"), gender: fd.get("gender"),
    };
  };
  if (advisorForm) {
    advisorForm.addEventListener("submit", (e) => {
      e.preventDefault();
      state.decisionDraft = readAdvisorForm();
      try { state.decisionResult = analyzeRewardCase(state.decisionDraft); }
      catch (err) { alert(err.message); return; }
      render();
      const out = document.querySelector(".advisor-output");
      if (out && window.innerWidth < 900) out.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    const countrySelect = advisorForm.querySelector('[name="country"]');
    if (countrySelect) countrySelect.addEventListener("change", () => {
      state.decisionDraft = readAdvisorForm();
      state.decisionResult = null;
      render();
    });
    const scenarioSelect = advisorForm.querySelector('[name="scenario"]');
    if (scenarioSelect) scenarioSelect.addEventListener("change", () => {
      state.decisionDraft = readAdvisorForm();
      state.decisionDraft.candidateType = REWARD_SCENARIOS.find((s) => s.id === state.decisionDraft.scenario)?.type || "Internal";
      state.decisionResult = null;
      render();
    });
  }
  const resetAdvisor = document.getElementById("resetAdvisor");
  if (resetAdvisor) resetAdvisor.addEventListener("click", () => {
    state.decisionDraft = { ...state.decisionDraft, salary: "" };
    state.decisionResult = null;
    render();
  });
  const exportAdvisor = document.getElementById("exportAdvisor");
  if (exportAdvisor) exportAdvisor.addEventListener("click", () => {
    const r = state.decisionResult;
    if (r) downloadCSV(`MTN_Reward_Decision_${r.input.country.replace(/\s+/g, "_")}_${new Date().toISOString().slice(0, 10)}.csv`, kvPairsToCSV("MTN GROUP — Reward Decision", decisionResultSections(r)));
  });
  const printAdvisor = document.getElementById("printAdvisor");
  if (printAdvisor) printAdvisor.addEventListener("click", () => window.print());
  const advisorCopilot = document.getElementById("advisorCopilot");
  if (advisorCopilot) advisorCopilot.addEventListener("click", () => {
    const r = state.decisionResult;
    if (!r) return;
    const prompt = `Analyse et challenge cette recommandation : candidat ${r.input.candidateType}, ${r.input.grade}, ${r.input.family}, ${r.input.country}, genre ${r.input.gender}, salaire actuel ${Math.round(r.input.salary)} ${r.country.currency}. Proposition ${Math.round(r.proposedLCY)} ${r.country.currency} (+${(r.increase * 100).toFixed(1)}%), risque ${r.riskCategory} ${r.riskScore}/100, confiance ${(r.confidence * 100).toFixed(0)}%. Donne les contrôles de gouvernance et les alternatives.`;
    state.tab = "copilot";
    render();
    const input = document.getElementById("copilotInput");
    if (input) { input.value = prompt; input.focus(); }
  });

  // Analyse en masse : Excel/CSV -> cinq agents -> file d'exceptions.
  const batchUpload = document.getElementById("batchUpload");
  if (batchUpload) batchUpload.addEventListener("change", () => {
    const file = batchUpload.files && batchUpload.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(e.target.result, { type: "array", cellDates: true });
        const first = wb.Sheets[wb.SheetNames[0]];
        const objects = XLSX.utils.sheet_to_json(first, { defval: null, raw: true });
        if (!objects.length) throw new Error(L("Le fichier ne contient aucune ligne.", "The file contains no rows."));
        runBatchAnalysis(objects, file.name);
        render();
      } catch (err) { alert(L("Échec de l’analyse : ", "Analysis failed: ") + err.message); }
    };
    reader.readAsArrayBuffer(file);
  });
  const batchTemplate = document.getElementById("batchTemplate");
  if (batchTemplate) batchTemplate.addEventListener("click", () => {
    const header = "Case ID;Country;Scenario;Current Salary LCY;Grade;Job Family;Gender";
    const example = "CASE-001;South Africa;Promotion;850000;Senior Manager;Technology;Female";
    downloadCSV("MTN_Bulk_Reward_Template.csv", "\ufeff" + header + "\n" + example);
  });
  const batchDemo = document.getElementById("batchDemo");
  if (batchDemo) batchDemo.addEventListener("click", () => { runBatchAnalysis(demoBatchRows(50), "50 synthetic demo cases"); render(); });
  const batchToggle = document.getElementById("batchToggle");
  if (batchToggle) batchToggle.addEventListener("click", () => { state.batch.showAll = !state.batch.showAll; render(); });
  const batchExport = document.getElementById("batchExport");
  if (batchExport) batchExport.addEventListener("click", () => {
    const objects = state.batch.results.map(batchFlat);
    const headers = uniq(objects.flatMap((o) => Object.keys(o)));
    downloadCSV(`MTN_Bulk_Reward_Results_${new Date().toISOString().slice(0, 10)}.csv`, toCSV(objects, headers.map((h) => ({ key: h, label: h }))));
  });
  const printBatch = document.getElementById("printBatch");
  if (printBatch) printBatch.addEventListener("click", () => window.print());
  view.querySelectorAll("[data-batch-open]").forEach((btn) => btn.addEventListener("click", () => {
    const item = state.batch.results[Number(btn.dataset.batchOpen)];
    if (!item || !item.result) return;
    state.decisionDraft = { ...item.input, salary: String(item.input.salary) };
    state.decisionResult = item.result;
    state.tab = "advisor";
    render();
  }));

  // Sous-onglets Reporting
  view.querySelectorAll("[data-subtab]").forEach((b) =>
    b.addEventListener("click", () => { state.reportTab = b.dataset.subtab; render(); }));

  // Filtres
  view.querySelectorAll("[data-f]").forEach((el) => {
    el.addEventListener("input", () => {
      state.filters[tabId] = state.filters[tabId] || {};
      state.filters[tabId][el.dataset.f] = el.value;
      render();
      const again = document.querySelector(`[data-f="${el.dataset.f}"]`);
      if (again && el.dataset.f === "search") { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
    });
  });

  // Tri
  view.querySelectorAll("th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      const cur = state.sort[tabId] || {};
      state.sort[tabId] = { key, dir: cur.key === key && cur.dir === 1 ? -1 : 1 };
      render();
    });
  });

  // Exports de tables
  view.querySelectorAll("[data-export]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const spec = currentFiltered(btn.dataset.export);
      if (spec) exportTable(btn.dataset.export, spec.objects, spec.cols, spec.name);
    });
  });

  // Entités cliquables (ID employé -> Fiche Personne, cas -> Decision Card)
  view.querySelectorAll("td[data-link]").forEach((td) => {
    td.addEventListener("click", () => {
      if (td.dataset.link === "person") { state.empId = td.dataset.val; state.tab = "person"; }
      else if (td.dataset.link === "decision") { state.caseId = td.dataset.val; state.tab = "decision"; }
      render();
    });
  });

  // Édition inline (double-clic)
  view.querySelectorAll("td[data-edit]").forEach((td) => {
    td.addEventListener("dblclick", () => {
      const field = td.dataset.edit, sheetName = td.dataset.sheet, rowKey = td.dataset.rowkey;
      const sheet = SHEET(sheetName);
      const obj = rowsAsObjects(sheet, sheetName).find((o) => String(o["Case ID"] || o["Employee ID"] || o["Emp ID"] || o["Benchmark ID"] || o["Cycle ID"] || o["Equity Review ID"] || o["Risk ID"] || o["Prompt ID"] || o["Market Code"]) === String(rowKey));
      const current = obj ? obj[field] : "";
      const input = document.createElement("input");
      input.type = "text";
      input.value = current == null ? "" : current;
      input.className = "cell-editor";
      td.textContent = "";
      td.appendChild(input);
      input.focus();
      input.select();
      const commit = () => {
        const raw = input.value.trim();
        const asNum = raw !== "" && !isNaN(Number(raw)) ? Number(raw) : raw;
        setEdit(sheetName, rowKey, field, raw === "" ? null : asNum);
        render();
      };
      input.addEventListener("blur", commit);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") render();
      });
    });
  });

  // Decision card
  const sel = document.getElementById("caseSelect");
  if (sel) sel.addEventListener("change", () => { state.caseId = sel.value; render(); });
  const expCase = document.getElementById("exportCase");
  if (expCase) expCase.addEventListener("click", () => {
    const o = rows("Offer Recap Master").find((x) => x["Case ID"] === state.caseId);
    if (o) downloadCSV(`MTN_Decision_${o["Case ID"]}_${o["Employee Name"].replace(/\s+/g, "_")}.csv`, kvPairsToCSV(`MTN GROUP — Offer Decision Card ${o["Case ID"]}`, decisionSections(o)));
  });
  const printCase = document.getElementById("printCase");
  if (printCase) printCase.addEventListener("click", () => window.print());

  // Fiche personne
  const empSel = document.getElementById("empSelect");
  if (empSel) empSel.addEventListener("change", () => { state.empId = empSel.value; render(); });
  const expPerson = document.getElementById("exportPerson");
  if (expPerson) expPerson.addEventListener("click", () => {
    const emp = rows("02_Employee_Master").find((e) => e["Employee ID"] === state.empId);
    const offers = rows("Offer Recap Master").filter((o) => o["Emp ID"] === state.empId);
    const equity = rows("06_Pay_Equity_Agent").filter((e) => e["Employee ID"] === state.empId);
    const retention = rows("07_Retention_Risk_Agent").filter((r) => r["Employee ID"] === state.empId);
    const planning = rows("05_Salary_Increase_Planning").filter((p) => p["Employee ID"] === state.empId);
    if (emp) downloadCSV(`MTN_Personne_${emp["Employee ID"]}_${emp["Employee Name"].replace(/\s+/g, "_")}.csv`, kvPairsToCSV(`MTN GROUP — Fiche Personne ${emp["Employee ID"]} — ${emp["Employee Name"]}`, personSections(emp, offers, equity, retention, planning)));
  });
  const printPerson = document.getElementById("printPerson");
  if (printPerson) printPerson.addEventListener("click", () => window.print());

  // Copilot — agent conversationnel (OpenAI avec fallback local)
  const cBtn = document.getElementById("copilotBtn");
  const cIn = document.getElementById("copilotInput");
  const cOut = document.getElementById("copilotAnswer");
  const ask = async () => {
    const q = cIn.value.trim();
    if (!q) return;
    cIn.value = "";
    state.chat.push({ role: "user", text: q, html: esc(q) });
    if (cOut) cOut.innerHTML = "";
    render();

    const pending = document.getElementById("chatThread");
    if (pending) {
      pending.insertAdjacentHTML("beforeend", `<div class="msg msg-bot"><div class="msg-who">Copilot</div><div class="msg-body"><span class="badge info">${state.agent.useAI ? "OpenAI · " + esc(state.agent.model) : "Moteur local"}</span> Analyse du dossier de données…</div></div>`);
      pending.scrollTop = pending.scrollHeight;
    }

    let html, text;
    if (state.agent.useAI) {
      try {
        const r = await callOpenAI(q);
        text = r.answer;
        html = mdToHtml(r.answer) + `<div class="agent-meta">Réponse générée par ${esc(r.model || state.agent.model)} (OpenAI) — données synthétiques.</div>`;
      } catch (e) {
        const local = copilotAnswer(q);
        text = "[moteur local] " + q;
        console.warn("Copilot API unavailable; local analytical fallback used.", e);
        html = `<span class="badge warn">${L("Service IA indisponible", "AI service unavailable")}</span> ${L("Réponse produite par le moteur analytique local.", "Answer produced by the local analytical engine.")}<br>${local}`;
      }
    } else {
      const local = copilotAnswer(q);
      text = "[moteur local] " + q;
      html = local + `<div class="agent-meta">Moteur local (OpenAI désactivé dans les paramètres).</div>`;
    }
    state.chat.push({ role: "assistant", text, html });
    render();
    const th = document.getElementById("chatThread");
    if (th) th.scrollTop = th.scrollHeight;
  };

  const rc = document.getElementById("resetChat");
  if (rc) rc.addEventListener("click", () => { state.chat = []; state.copilotAnswer = null; render(); });

  if (cBtn) cBtn.addEventListener("click", ask);
  if (cIn) cIn.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(); });

  // Cartes Q&A cliquables : pré-remplit la question et lance la requête
  view.querySelectorAll(".qa-card[data-prompt]").forEach((card) => {
    card.addEventListener("click", () => {
      const inEl = document.getElementById("copilotInput");
      if (inEl) { inEl.value = card.dataset.prompt; inEl.focus(); }
      ask();
    });
  });

  // Paramètres de l'agent
  const panel = document.getElementById("agentSettings");
  const toggleBtn = document.getElementById("agentSettingsBtn");
  if (toggleBtn && panel) toggleBtn.addEventListener("click", () => {
    panel.style.display = panel.style.display === "none" ? "block" : "none";
  });
  const saveAgentBtn = document.getElementById("saveAgent");
  if (saveAgentBtn) saveAgentBtn.addEventListener("click", () => {
    document.querySelectorAll("[data-agent]").forEach((el) => {
      const k = el.dataset.agent;
      state.agent[k] = k === "useAI" ? el.value === "true" : (k === "systemAppend" || k === "model" ? el.value : parseFloat(el.value));
    });
    saveAgentSettings();
    render();
  });
  const resetAgentBtn = document.getElementById("resetAgent");
  if (resetAgentBtn) resetAgentBtn.addEventListener("click", () => {
    state.agent = structuredClone(DEFAULT_AGENT);
    saveAgentSettings();
    render();
  });

  // Config
  const saveBtn = document.getElementById("saveConfig");
  if (saveBtn) saveBtn.addEventListener("click", () => {
    document.querySelectorAll("[data-cfg]").forEach((el) => { CONFIG[el.dataset.cfg] = parseFloat(el.value); });
    document.querySelectorAll("[data-cfg-scenario]").forEach((el) => { CONFIG.scenarioCaps[el.dataset.cfgScenario] = parseFloat(el.value); });
    document.querySelectorAll("[data-cfg-country]").forEach((el) => {
      const code = el.dataset.cfgCountry, k = el.dataset.k;
      CONFIG.countries[code] = CONFIG.countries[code] || {};
      CONFIG.countries[code][k] = parseFloat(el.value);
    });
    MODEL_ANALYTICS_CACHE = null;
    saveConfig();
    render();
  });
  const resetBtn = document.getElementById("resetConfig");
  if (resetBtn) resetBtn.addEventListener("click", () => {
    CONFIG = structuredClone(DEFAULT_CONFIG);
    MODEL_ANALYTICS_CACHE = null;
    saveConfig();
    render();
  });
  const resetEditsBtn = document.getElementById("resetEdits");
  if (resetEditsBtn) resetEditsBtn.addEventListener("click", () => {
    EDITS = {};
    saveEdits();
    render();
  });
}

/* ==================================================================
   CHARGEMENT EXCEL À L'EXÉCUTION (éléments chargeables)
   ================================================================== */
function gridFromSheet(ws) {
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null })
    .map((r) => r.map((c) => c instanceof Date ? c.toISOString().slice(0, 10) : (typeof c === "string" && !c.trim() ? null : c)));
}
const firstNonEmpty = (grid, from = 0) => { for (let i = from; i < grid.length; i++) if (grid[i].some((c) => c != null)) return i; return -1; };

function jsParseTabular(grid, headerIdx, groupIdx = null) {
  const titleIdx = firstNonEmpty(grid);
  const headers = grid[headerIdx];
  const width = Math.max(...headers.map((h, i) => (h != null ? i + 1 : 0)));
  const cleanHeaders = [];
  const seen = {};
  for (let i = 0; i < width; i++) {
    let h = headers[i] != null ? String(headers[i]) : `Column ${i + 1}`;
    if (seen[h]) { seen[h]++; h = `${h} (${seen[h]})`; } else seen[h] = 1;
    cleanHeaders.push(h);
  }
  let groups = new Array(width).fill(null);
  if (groupIdx != null && grid[groupIdx]) {
    let cur = null;
    for (let i = 0; i < width; i++) { if (grid[groupIdx][i] != null) cur = grid[groupIdx][i]; groups[i] = cur; }
  }
  const rows = [];
  for (let i = headerIdx + 1; i < grid.length; i++) {
    const r = grid[i].slice(0, width);
    while (r.length < width) r.push(null);
    if (r.some((c) => c != null)) rows.push(r);
  }
  return { title: titleIdx >= 0 ? String(grid[titleIdx][0] ?? "") : "", headers: cleanHeaders, groups, rows };
}

function jsParseRaw(grid) {
  const lines = grid.filter((r) => r.some((c) => c != null))
    .map((r) => r.filter((c) => c != null).map(String).join(" | "));
  return { title: lines[0] || "", lines };
}

function jsParseExec(grid) {
  const get = (r, c) => (grid[r - 1] && grid[r - 1][c - 1] != null ? grid[r - 1][c - 1] : null);
  const kpis = [];
  [[5, 6], [8, 9]].forEach(([lr, vr]) => [2, 4, 6].forEach((col) => {
    if (get(lr, col) != null) kpis.push({ label: get(lr, col), value: get(vr, col) });
  }));
  const offerMix = [];
  for (let r = 15; r <= 20; r++) if (get(r, 2) != null) offerMix.push({ reason: get(r, 2), cases: get(r, 3), cost: get(r, 4), avgIncrease: get(r, 5) });
  const segments = [];
  for (let r = 15; r <= 19; r++) if (get(r, 5) != null) segments.push({ segment: get(r, 5), count: get(r, 6) });
  const governance = [];
  [22, 23].forEach((r) => { if (get(r, 10) != null) governance.push({ decision: get(r, 10), count: get(r, 11) }); });
  return { kpis, offerMix, segments, governance };
}

function ingestWorkbook(arrayBuffer, filename) {
  const wb = XLSX.read(arrayBuffer, { type: "array", cellDates: true });
  let loaded = 0;
  for (const name of wb.SheetNames) {
    const grid = gridFromSheet(wb.Sheets[name]);
    if (name === "Offer Recap Master") { DATA.offer["Offer Recap Master"] = jsParseTabular(grid, 3, 2); loaded++; }
    else if (name === "Exec Dashboard") { DATA.offer["Exec Dashboard"] = jsParseExec(grid); loaded++; }
    else if (name === "Guide") { DATA.offer["Guide"] = jsParseRaw(grid); loaded++; }
    else if (name === "00_ReadMe") { DATA.templates[name] = jsParseRaw(grid); loaded++; }
    else {
      const titleIdx = firstNonEmpty(grid);
      const headerIdx = firstNonEmpty(grid, titleIdx + 1);
      if (headerIdx > 0) { DATA.templates[name] = jsParseTabular(grid, headerIdx); loaded++; }
    }
  }
  DATA.sources = uniq([...(DATA.sources || []), filename]);
  DATA.generatedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
  MODEL_ANALYTICS_CACHE = null;
  return loaded;
}

function handleFile(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const n = ingestWorkbook(e.target.result, file.name);
      state.tab = "exec";
      state.caseId = null;
      state.empId = null;
      render();
      alert(`Classeur « ${file.name} » chargé : ${n} onglets intégrés.`);
    } catch (err) {
      alert("Échec de lecture du fichier : " + err.message);
    }
  };
  reader.readAsArrayBuffer(file);
}

document.getElementById("xlsxUpload").addEventListener("change", (e) => {
  if (e.target.files[0]) handleFile(e.target.files[0]);
  e.target.value = "";
});

const dz = document.getElementById("dropZone");
["dragenter", "dragover"].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); dz.style.display = "block"; dz.classList.toggle("over", ev === "dragover"); }));
document.addEventListener("dragleave", (e) => { if (e.relatedTarget === null) { dz.classList.remove("over"); dz.style.display = "none"; } });
document.addEventListener("drop", (e) => {
  e.preventDefault();
  dz.classList.remove("over"); dz.style.display = "none";
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f && /\.xlsx?$/i.test(f.name)) handleFile(f);
});

/* ---------------- Démarrage ---------------- */
if (typeof location !== "undefined" && location.hash) {
  const raw = location.hash.slice(1);
  const [id, sub] = raw.split("-");
  if (TABS.some((t) => t.id === id)) {
    state.tab = id;
    if (id === "exec" && ["overview", "analytics", "export"].includes(sub)) state.reportTab = sub;
  }
  window.addEventListener("hashchange", () => {
    const r = location.hash.slice(1);
    const [i, s] = r.split("-");
    if (TABS.some((t) => t.id === i)) {
      state.tab = i;
      if (i === "exec" && ["overview", "analytics", "export"].includes(s)) state.reportTab = s;
      render();
    }
  });
}
render();
