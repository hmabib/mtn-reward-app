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
  tab: "exec",
  caseId: null,
  empId: null,
  filters: {},          // tabId -> {search, country, family}
  sort: {},             // tabId -> {key, dir: 1|-1}
  copilotAnswer: null,
};

/* ---------------- Configuration (éléments configurables) ---------------- */
const CONFIG_KEY = "mtnRewardConfig";
const EDITS_KEY = "mtnRewardEdits";

const DEFAULT_CONFIG = {
  targetCompa: 0.90,
  equityGap: 0.05,
  retentionHigh: 70,
  retentionMedium: 40,
  countries: {},
};

function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return structuredClone(DEFAULT_CONFIG);
    const saved = JSON.parse(raw);
    return { ...structuredClone(DEFAULT_CONFIG), ...saved, countries: { ...(saved.countries || {}) } };
  } catch { return structuredClone(DEFAULT_CONFIG); }
}
let CONFIG = loadConfig();
function saveConfig() { localStorage.setItem(CONFIG_KEY, JSON.stringify(CONFIG)); }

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

/* ---------------- Helpers format ---------------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtUSD = (v) => num(v) == null ? "—" : "$" + Math.round(v).toLocaleString("en-US");
const fmtNum = (v) => num(v) == null ? "—" : Math.round(v).toLocaleString("en-US");
const fmtPct = (v, d = 1) => num(v) == null ? "—" : (v * 100).toFixed(d) + "%";
const fmtRatio = (v) => num(v) == null ? "—" : v.toFixed(2);
const fmtDate = (v) => !v ? "—" : String(v).slice(0, 10);
const clean = (v) => (v == null || isErr(v) || v === "" ? "—" : v);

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
      return `<td class="${c.num ? "num" : ""}" ${editable}>${html}</td>`;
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
    return `<th ${sortable}>${esc(c.label)}${arrow}</th>`;
  }).join("");

  return `<div class="table-wrap"><table class="data" data-tab="${esc(tab)}">
    <thead>${groupRow}<tr>${headCells}</tr></thead>
    <tbody>${rows || `<tr><td colspan="${columns.length}">Aucune donnée</td></tr>`}</tbody>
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
    ${search ? `<input type="search" placeholder="Rechercher…" data-f="search" value="${esc(f.search || "")}">` : ""}
    ${countries.length ? `<select data-f="country"><option value="">Pays (tous)</option>${countries.map((c) => `<option ${f.country === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
    ${families.length ? `<select data-f="family"><option value="">Job family (toutes)</option>${families.map((c) => `<option ${f.family === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
    ${exportFn ? `<button class="btn btn-small" data-export="${exportFn}">Exporter CSV</button>` : ""}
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
   VUES
   ================================================================== */

/* ---------- 1. Exec Dashboard ---------- */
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

  return `
    <div class="section-title"><h2>Executive Dashboard</h2><span class="tag">MTN Group · Salary Offer Recap</span></div>
    <p class="section-sub">Portefeuille des cas d'offre actifs — sortie intégrée des 5 agents Reward (données synthétiques, chargées depuis Excel).</p>
    <div class="kpi-grid">${kpis.map((k) => `
      <div class="kpi ${k.cls || ""}"><div class="label">${esc(k.label)}</div><div class="value">${k.value}</div><div class="hint">${esc(k.hint)}</div></div>`).join("")}
    </div>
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
    <div class="section-title"><h2>Offer Decision Card</h2><span class="tag">Fiche décisionnelle</span></div>
    <p class="section-sub">Sélectionnez un cas — la fiche se met à jour automatiquement. Export CSV ou impression PDF disponibles.</p>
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
  { key: "Case ID", label: "Cas" },
  { key: "Employee ID", label: "Employé" },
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
    <div class="section-title"><h2>Agent 1 — Salary Proposal</h2><span class="tag">${filtered.length} / ${objects.length} cas</span></div>
    <p class="section-sub">Analyse automatique des demandes : promotions, contre-offres, rétention, ajustements marché. Cliquez un en-tête pour trier, double-clic sur une cellule pour modifier.</p>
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
    <p class="section-sub">Benchmark marché (P25/P50/P75) vs salaires internes, ajusté pour pays, inflation, rareté des compétences et taux de change.</p>
    ${filterBar("benchmark", { countries, families, exportFn: "benchmark" })}
    ${dataTable(filtered, BENCH_COLS, { tab: "benchmark", editable: true, rowKey: "Benchmark ID", sheetName: "04_Salary_Benchmarking_Agent" })}`;
}

/* ---------- 5. Increase Planning ---------- */
const PLAN_COLS = [
  { key: "Cycle ID", label: "Cycle" },
  { key: "Employee ID", label: "Employé" },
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
    <p class="section-sub">Allocation automatique du budget merit : performance, compa-ratio, équité et risque de rétention. Seuil compa configurable : <strong>${fmtPct(CONFIG.targetCompa, 0)}</strong>.</p>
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
  { key: "Employee ID", label: "Employé" },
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
    <div class="section-title"><h2>Agent 4 — Pay Equity &amp; Fair Pay</h2><span class="tag">${flagged} écarts &gt; ${fmtPct(CONFIG.equityGap, 0)}</span></div>
    <p class="section-sub">Détection des écarts genre / nationalité / expat-local, compression salariale et inéquités internes. Seuil configurable : <strong>${fmtPct(CONFIG.equityGap, 0)}</strong>.</p>
    ${filterBar("equity", { countries, exportFn: "equity" })}
    ${dataTable(filtered, EQUITY_COLS, { tab: "equity", editable: true, rowKey: "Equity Review ID", sheetName: "06_Pay_Equity_Agent" })}`;
}

/* ---------- 7. Retention Risk ---------- */
const catOf = (score) => score == null ? "n/a" : score >= CONFIG.retentionHigh ? "High" : score >= CONFIG.retentionMedium ? "Medium" : "Low";

const RETENTION_COLS = [
  { key: "Risk ID", label: "ID" },
  { key: "Employee ID", label: "Employé" },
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

/* ---------- 8. Reward Copilot ---------- */
function copilotAnswer(q) {
  const query = q.toLowerCase();
  const employees = rows("02_Employee_Master");
  const bench = rows("04_Salary_Benchmarking_Agent");
  const retention = rows("07_Retention_Risk_Agent");

  let m = query.match(/(\d{2,3})\s*%.*compa|compa.*?(\d{2,3})\s*%/);
  if (m && /budget|co[uû]t|cost|move|atteindre/.test(query)) {
    const target = parseInt(m[1] || m[2], 10) / 100;
    let cost = 0, count = 0;
    employees.forEach((e) => {
      const sal = num(e["Current Salary USD"]), mid = num(e["Range Mid USD"]);
      if (sal != null && mid != null && sal < target * mid) { cost += target * mid - sal; count++; }
    });
    return `Pour amener tous les employés à <strong>${(target * 100).toFixed(0)}% de compa-ratio</strong> : <strong>${fmtUSD(cost)}</strong> nécessaires pour <strong>${count} employés</strong> sous la cible (données Employee Master, ${employees.length} employés). Règle de gouvernance : validation Finance requise.`;
  }

  if (/below market|sous le march|under market/.test(query)) {
    const countries = uniq(employees.map((e) => e.Country));
    const country = countries.find((c) => query.includes(c.toLowerCase()));
    const pool = country ? employees.filter((e) => e.Country === country) : employees;
    const below = pool.filter((e) => (num(e["Compa Ratio"]) || 1) < CONFIG.targetCompa)
      .sort((a, b) => num(a["Compa Ratio"]) - num(b["Compa Ratio"])).slice(0, 8);
    const rows = below.map((e) => `<tr><td>${esc(e["Employee ID"])}</td><td>${esc(e["Employee Name"])}</td><td>${esc(e["Role Title"])}</td><td class="num">${fmtRatio(num(e["Compa Ratio"]))}</td><td class="num">${fmtUSD(e["Current Salary USD"])}</td></tr>`).join("");
    return `<strong>${below.length ? below.length + "+" : 0} employés sous ${fmtPct(CONFIG.targetCompa, 0)} de compa-ratio${country ? " — " + esc(country) : ""}</strong> (seuil configurable) :
      <div class="table-wrap" style="margin-top:8px"><table class="data"><thead><tr><th>ID</th><th>Nom</th><th>Rôle</th><th class="num">Compa</th><th class="num">Salaire</th></tr></thead><tbody>${rows || "<tr><td colspan='5'>Aucun</td></tr>"}</tbody></table></div>`;
  }

  if (/range|fourchette|benchmark/.test(query)) {
    const levels = ["General Manager", "Senior Manager", "Executive", "Manager", "Specialist"];
    const level = levels.find((l) => query.includes(l.toLowerCase()));
    const countries = uniq(bench.map((b) => b.Country));
    const country = countries.find((c) => query.includes(c.toLowerCase()));
    const families = uniq(bench.map((b) => b["Job Family"]));
    const family = families.find((f) => query.includes(f.toLowerCase()));
    let hits = bench.filter((b) => (!level || b["Role/Level"] === level) && (!country || b.Country === country) && (!family || b["Job Family"] === family)).slice(0, 6);
    if (!hits.length) hits = bench.slice(0, 3);
    const rows = hits.map((b) => `<tr><td>${esc(b.Country)}</td><td>${esc(b["Job Family"])}</td><td>${esc(b["Role/Level"])}</td><td class="num">${fmtUSD(b["Market P25 USD"])}</td><td class="num">${fmtUSD(b["Market P50 USD"])}</td><td class="num">${fmtUSD(b["Market P75 USD"])}</td><td>${badgeFor(b["Recommended Action"])}</td></tr>`).join("");
    return `Fourchettes marché ${level ? `pour <strong>${esc(level)}</strong>` : ""}${family ? ` · ${esc(family)}` : ""}${country ? ` · ${esc(country)}` : ""} :
      <div class="table-wrap" style="margin-top:8px"><table class="data"><thead><tr><th>Pays</th><th>Famille</th><th>Niveau</th><th class="num">P25</th><th class="num">P50</th><th class="num">P75</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  if (/retention|risque|flight|départ/.test(query)) {
    const top = retention.slice().sort((a, b) => (num(b["Retention Risk Score"]) || 0) - (num(a["Retention Risk Score"]) || 0)).slice(0, 5);
    const rows = top.map((r) => `<tr><td>${esc(r["Employee ID"])}</td><td>${esc(r.Country)}</td><td>${esc(r.Level)}</td><td class="num">${fmtNum(r["Retention Risk Score"])}</td><td>${badgeFor(r["Risk Category"])}</td><td>${esc(clean(r["Pay Action"]))}</td></tr>`).join("");
    return `Top 5 des risques de rétention :
      <div class="table-wrap" style="margin-top:8px"><table class="data"><thead><tr><th>Employé</th><th>Pays</th><th>Niveau</th><th class="num">Score</th><th>Catégorie</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  return `Je peux répondre à partir des données Excel chargées. Exemples :
    <ul>
      <li>« Quel budget pour amener tous les employés à 90% de compa-ratio ? »</li>
      <li>« Who is below market in Cameroon ? »</li>
      <li>« Salary range for Senior Manager Procurement Dubai »</li>
      <li>« Top risques de rétention »</li>
    </ul>`;
}

function viewCopilot() {
  const qa = rows("08_Reward_BP_Copilot_QA");
  const cards = qa.map((c) => `
    <div class="qa-card">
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

  return `
    <div class="section-title"><h2>Agent 6 — Reward Business Partner Copilot</h2><span class="tag">Q&amp;A gouverné</span></div>
    <p class="section-sub">Posez une question en langage naturel : réponses instantanées conformes aux politiques Reward MTN et aux données chargées.</p>
    <div class="copilot-ask">
      <input id="copilotInput" type="text" placeholder="Ex. : Quel budget pour amener tous les employés à 90% de compa-ratio ?">
      <button class="btn btn-dark" id="copilotBtn">Demander</button>
    </div>
    <div class="copilot-answer" id="copilotAnswer">${state.copilotAnswer || "Posez une question ci-dessus, ou parcourez les scénarios types ci-dessous."}</div>
    <h3 style="margin:18px 0 10px">Scénarios types (dataset Q&amp;A)</h3>
    <div class="qa-grid">${cards}</div>`;
}

/* ---------- 9. Employee Master ---------- */
const EMP_COLS = [
  { key: "Employee ID", label: "ID" },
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
  { id: "exec", label: "Exec Dashboard", view: viewExec },
  { id: "decision", label: "Decision Card", view: viewDecision },
  { id: "person", label: "Fiche Personne", view: viewPerson },
  { id: "proposal", label: "Salary Proposal", view: viewProposal },
  { id: "benchmark", label: "Benchmarking", view: viewBenchmark },
  { id: "planning", label: "Increase Planning", view: viewPlanning },
  { id: "equity", label: "Pay Equity", view: viewEquity },
  { id: "retention", label: "Retention Risk", view: viewRetention },
  { id: "copilot", label: "Reward Copilot", view: viewCopilot },
  { id: "employees", label: "Employee Master", view: viewEmployees },
  { id: "config", label: "Configuration", view: viewConfig },
  { id: "dict", label: "Data Dictionary", view: viewDict },
  { id: "sources", label: "Sources", view: viewSources },
];

function renderNav() {
  document.getElementById("mainNav").innerHTML = TABS.map((t) =>
    `<button data-tab="${t.id}" class="${t.id === state.tab ? "active" : ""}">${esc(t.label)}</button>`).join("");
}

function render() {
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
  document.getElementById("generatedAt").textContent = DATA.generatedAt ? `Données générées le ${DATA.generatedAt}` : "";
}

function attachHandlers(tabId) {
  document.querySelectorAll("#mainNav button").forEach((b) =>
    b.addEventListener("click", () => { state.tab = b.dataset.tab; render(); }));

  const view = document.getElementById("view");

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

  // Copilot
  const cBtn = document.getElementById("copilotBtn");
  const cIn = document.getElementById("copilotInput");
  const ask = () => { if (cIn.value.trim()) { state.copilotAnswer = copilotAnswer(cIn.value.trim()); render(); } };
  if (cBtn) cBtn.addEventListener("click", ask);
  if (cIn) cIn.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(); });

  // Config
  const saveBtn = document.getElementById("saveConfig");
  if (saveBtn) saveBtn.addEventListener("click", () => {
    document.querySelectorAll("[data-cfg]").forEach((el) => { CONFIG[el.dataset.cfg] = parseFloat(el.value); });
    document.querySelectorAll("[data-cfg-country]").forEach((el) => {
      const code = el.dataset.cfgCountry, k = el.dataset.k;
      CONFIG.countries[code] = CONFIG.countries[code] || {};
      CONFIG.countries[code][k] = parseFloat(el.value);
    });
    saveConfig();
    render();
  });
  const resetBtn = document.getElementById("resetConfig");
  if (resetBtn) resetBtn.addEventListener("click", () => {
    CONFIG = structuredClone(DEFAULT_CONFIG);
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
  const h = location.hash.slice(1);
  if (TABS.some((t) => t.id === h)) state.tab = h;
  window.addEventListener("hashchange", () => {
    const id = location.hash.slice(1);
    if (TABS.some((t) => t.id === id)) { state.tab = id; render(); }
  });
}
render();
