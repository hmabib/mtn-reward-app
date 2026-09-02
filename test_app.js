// Harnais de test Node : DOM simulé + chargement data.js + app.js + tests des vues
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const elements = {};
function makeEl(id) {
  return {
    id, innerHTML: "", textContent: "", value: "", style: {},
    dataset: {}, classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    focus() {}, setSelectionRange() {}, appendChild() {}, click() {},
  };
}
const documentStub = {
  getElementById(id) { return elements[id] || (elements[id] = makeEl(id)); },
  querySelectorAll() { return []; },
  createElement() { return makeEl("dyn-" + Math.random()); },
  addEventListener() {},
};

const localStorageStub = { _s: {}, getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = v; }, removeItem(k) { delete this._s[k]; } };

const sandbox = {
  console, document: documentStub, localStorage: localStorageStub,
  window: {}, alert: (m) => console.log("[alert]", m),
  FileReader: function () {}, structuredClone: global.structuredClone,
  Blob: function () {}, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} },
  setTimeout,
};
sandbox.window = sandbox;
vm.createContext(sandbox);

vm.runInContext(fs.readFileSync(path.join(__dirname, "assets/xlsx.full.min.js"), "utf8"), sandbox, { filename: "xlsx.js" });
console.log("XLSX chargé:", typeof sandbox.XLSX !== "undefined" ? "OK" : "ABSENT");

vm.runInContext(fs.readFileSync(path.join(__dirname, "data.js"), "utf8"), sandbox, { filename: "data.js" });
vm.runInContext(fs.readFileSync(path.join(__dirname, "app.js"), "utf8"), sandbox, { filename: "app.js" });

let failures = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "  PASS " : "  FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) failures++;
};
const run = (code) => vm.runInContext(code, sandbox);

// 1. Toutes les vues rendent du HTML non vide
console.log("\n== Rendu des vues ==");
const tabs = ["advisor", "batch", "model", "exec", "decision", "person", "proposal", "benchmark", "planning", "equity", "retention", "copilot", "employees", "config", "dict", "sources"];
for (const t of tabs) {
  let html = "", err = null;
  try { html = run(`state.tab="${t}"; (TABS.find(x=>x.id==="${t}").view)()`); } catch (e) { err = e; }
  check(`vue ${t}`, !err && typeof html === "string" && html.length > 200, err ? err.message : html.length + " chars");
}

// 2. Cohérence des données
console.log("\n== Cohérence des données ==");
const master = run(`rows("Offer Recap Master")`);
check("36 cas dans Offer Recap Master", master.length === 36, master.length + " cas");
const totalCost = master.reduce((s, o) => s + (o["Cost Impact (USD)"] || 0), 0);
check("Coût total ≈ 762 187", Math.abs(totalCost - 762186.5852) < 1, totalCost.toFixed(0));
check("10 cas High priority", master.filter((o) => o["Offer Priority"] === "High").length === 10);
check("6 flags underpayment", master.filter((o) => String(o["Pay Equity Flag"] || "").includes("underpay")).length === 6);
check("22 cas below market", master.filter((o) => String(o["Market Flag"] || "").includes("Below")).length === 22);

// 2b. Assistant de décision à 4 informations
console.log("\n== Reward Decision Studio ==");
const rewardCase = run(`analyzeRewardCase({ country:"Congo B", candidateType:"Internal", scenario:"Counter-offer", salary:39000000, grade:"Manager", family:"Digital", gender:"Female" })`);
check("minimum de cohorte appliqué avec fallback", rewardCase.peer.rows.length >= 5 && rewardCase.peer.label.includes("proxy") && rewardCase.bench.rows.length === 1, `${rewardCase.peer.rows.length} pairs / ${rewardCase.bench.rows.length} benchmark`);
check("benchmark P25/P50/P75 disponible", rewardCase.p25 > 0 && rewardCase.p50 > rewardCase.p25 && rewardCase.p75 > rewardCase.p50, `${rewardCase.p25}/${rewardCase.p50}/${rewardCase.p75}`);
check("proposition non destructive", rewardCase.proposedLCY >= rewardCase.input.salary && rewardCase.increase >= 0, `${rewardCase.proposedLCY.toFixed(0)} XAF`);
check("risque et confiance bornés", rewardCase.riskScore >= 0 && rewardCase.riskScore <= 100 && rewardCase.confidence >= 0 && rewardCase.confidence <= 1, `${rewardCase.riskScore}/100 · ${(rewardCase.confidence * 100).toFixed(0)}%`);
check("gouvernance explicite", Array.isArray(rewardCase.governance) && rewardCase.governance.length > 0, rewardCase.governance.join(" · "));
check("cinq agents structurés", Object.keys(rewardCase.agents).length === 5 && rewardCase.orchestration && Array.isArray(rewardCase.orchestration.conflicts), Object.keys(rewardCase.agents).join(", "));
check("benchmarks pays et métier", rewardCase.comparisons.country.count > 0 && rewardCase.comparisons.job.count > 0, `${rewardCase.comparisons.country.count}/${rewardCase.comparisons.job.count}`);
run(`state.decisionDraft={ country:"Congo B", candidateType:"Internal", scenario:"Counter-offer", salary:"39000000", grade:"Manager", family:"Digital", gender:"Female" }; state.decisionResult=analyzeRewardCase(state.decisionDraft);`);
const advisorHtml = run(`viewAdvisor()`);
check("résultat consolidé des 5 agents", advisorHtml.includes("Recommandation consolidée") && advisorHtml.includes("Benchmark marché") && advisorHtml.includes("Pay gender equity"), advisorHtml.length + " chars");
run(`state.decisionResult=null;`);

// 2c. Audit de réalisme et d'équité du moteur de proposition
console.log("\n== Salary Recommendation Realism Audit ==");
const realism = run(`(() => {
  const employees = rows("02_Employee_Master").slice(0, 60);
  const scenarios = REWARD_SCENARIOS.map(s => s.id);
  const stats = Object.fromEntries(scenarios.map(s => [s, { n: 0, maxIncrease: 0, capped: 0 }]));
  let valid = true, noPayCuts = true, coherentRanges = true, withinCaps = true, withinP75 = true, fxExact = true;
  for (const e of employees) for (const scenario of scenarios) {
    const r = analyzeRewardCase({ country:e.Country, scenario, salary:e["Current Base Salary LCY"], grade:e["Grade/Level"], family:e["Job Family"], gender:e.Gender });
    valid = valid && [r.salaryUSD,r.targetUSD,r.proposedLCY,r.increase,r.lowUSD,r.highUSD,r.policyCap,r.idealTargetUSD,r.residualGapUSD].every(Number.isFinite);
    noPayCuts = noPayCuts && r.targetUSD + .01 >= r.salaryUSD;
    coherentRanges = coherentRanges && r.lowUSD <= r.targetUSD + .01 && r.highUSD + .01 >= r.targetUSD;
    withinCaps = withinCaps && r.increase <= r.policyCap + 1e-9;
    withinP75 = withinP75 && (!r.p75 || r.targetUSD <= Math.max(r.salaryUSD, r.p75) + .01);
    fxExact = fxExact && Math.abs(r.proposedLCY / r.country.fx - r.targetUSD) < .01;
    stats[scenario].n++; stats[scenario].maxIncrease = Math.max(stats[scenario].maxIncrease, r.increase); if (r.capApplied) stats[scenario].capped++;
  }
  let genderInvariant = true;
  for (const e of employees.slice(0, 20)) for (const scenario of scenarios) {
    const base = { country:e.Country, scenario, salary:e["Current Base Salary LCY"], grade:e["Grade/Level"], family:e["Job Family"] };
    const values = ["Female","Male","Non-binary","Not disclosed"].map(g => analyzeRewardCase({...base, gender:g}).targetUSD);
    genderInvariant = genderInvariant && values.every(v => Math.abs(v - values[0]) < .0001);
  }
  return { cases: employees.length * scenarios.length, valid, noPayCuts, coherentRanges, withinCaps, withinP75, fxExact, genderInvariant, stats };
})()`);
check("360 simulations numériques valides", realism.cases === 360 && realism.valid, realism.cases + " cas");
check("aucune baisse de salaire proposée", realism.noPayCuts);
check("fourchettes cohérentes autour de la proposition", realism.coherentRanges);
check("plafonds réalistes respectés par scénario", realism.withinCaps, JSON.stringify(realism.stats));
check("aucune proposition au-delà du P75 sans salaire déjà supérieur", realism.withinP75);
check("conversion devise locale / USD exacte", realism.fxExact);
check("proposition strictement invariante au genre", realism.genderInvariant);
const meritReality = run(`analyzeRewardCase({country:"South Africa",scenario:"Merit Increase",salary:900000,grade:"Manager",family:"Technology",gender:"Female"})`);
check("merit réaliste : budget pays, pas rattrapage marché massif", Math.abs(meritReality.increase - meritReality.country.budget) < 1e-9 && meritReality.increase < .10, `${(meritReality.increase*100).toFixed(1)}%`);
const inputAnomaly = run(`analyzeRewardCase({country:"South Africa",scenario:"Merit Increase",salary:9000,grade:"Manager",family:"Technology",gender:"Female"})`);
check("anomalie mensuel/devise détectée et confiance réduite", inputAnomaly.salaryInputFlag && inputAnomaly.confidence < .5 && inputAnomaly.orchestration.decision === "exception");
const invalidDimensionRejected = run(`(() => { try { analyzeRewardCase({country:"Atlantis",scenario:"Merit Increase",salary:900000,grade:"Manager",family:"Technology",gender:"Female"}); return false; } catch(e) { return /inconnu|unknown/i.test(e.message); } })()`);
check("pays/grade/métier inconnus rejetés", invalidDimensionRejected);

// 2d. Batch, exceptions et gouvernance modèles
console.log("\n== Bulk Analysis & Model Governance ==");
const bulk = run(`runBatchAnalysis(demoBatchRows(50), "test 50 cases")`);
check("50 cas analysés", bulk.length === 50 && bulk.every(x => x.result || x.error), bulk.length + " cas");
check("sorties locales et USD exportables", (() => { const o = run(`batchFlat(state.batch.results.find(x=>x.result))`); return o["Current Salary LCY"] > 0 && o["Current Salary USD"] > 0 && o["Proposed Salary LCY"] > 0 && o["Proposed Salary USD"] > 0; })());
check("file d'exceptions calculée", bulk.some(x => x.exception) && bulk.filter(x=>x.exception).every(x => x.result.orchestration.review_agents.length || x.result.confidence < .70 || x.result.orchestration.conflicts.length), `${bulk.filter(x=>x.exception).length} exceptions (cohortes synthétiques faibles)`);
const modelGov = run(`modelAnalytics()`);
check("régression pay equity contrôlée", modelGov.payEquity.n >= 50 && Number.isFinite(modelGov.payEquity.controlledGap) && modelGov.payEquity.controls.includes("grade"), `${modelGov.payEquity.n} observations`);
check("calibration rétention honnête sans outcome", modelGov.retentionCalibration.status === "not_calibrated" && modelGov.retentionCalibration.requiredField, modelGov.retentionCalibration.status);
check("monitoring dérive et couverture", Number.isFinite(modelGov.salaryPsi) && modelGov.cohortCoverage >= 0 && modelGov.cohortCoverage <= 1, `${modelGov.salaryPsi.toFixed(3)} / ${(modelGov.cohortCoverage*100).toFixed(0)}%`);
check("dashboard batch rendu", run(`viewBatch()`).includes("Reward") && run(`viewBatch()`).includes("USD"));
run(`state.locale="en";`);
check("parcours bilingue anglais", run(`viewAdvisor()`).includes("A complete reward decision") && run(`viewBatch()`).includes("Bulk analysis"));
run(`state.locale="fr";`);

// 3. Tri
console.log("\n== Tri ==");
run(`state.sort = { employees: { key: "Current Salary USD", dir: 1 } };`);
const sorted = run(`sortObjects(rows("02_Employee_Master"), "employees")`);
const sal0 = sorted[0]["Current Salary USD"], salN = sorted[sorted.length - 1]["Current Salary USD"];
check("tri ascendant salaire", sal0 <= salN, `${sal0} -> ${salN}`);
run(`state.sort = { employees: { key: "Current Salary USD", dir: -1 } };`);
const sortedDesc = run(`sortObjects(rows("02_Employee_Master"), "employees")`);
check("tri descendant salaire", sortedDesc[0]["Current Salary USD"] >= sortedDesc[sortedDesc.length - 1]["Current Salary USD"]);
run(`state.sort = {};`);

// 4. Export CSV
console.log("\n== Exports ==");
const csv = run(`toCSV(rows("02_Employee_Master").slice(0,3), EMP_COLS)`);
check("CSV employés (BOM + en-têtes + 3 lignes)", csv.startsWith("﻿") && csv.split("\n").length === 4, csv.split("\n").length + " lignes");
check("CSV séparateur ;", csv.split("\n")[0].split(";").length === run(`EMP_COLS.length`));
const ficheCsv = run(`(() => { const o = rows("Offer Recap Master")[0]; return kvPairsToCSV("Titre", decisionSections(o)); })()`);
check("CSV fiche cas (sections)", ficheCsv.includes("Candidat & rôle") && ficheCsv.includes("Gouvernance"), ficheCsv.split("\n").length + " lignes");
const spec = run(`currentFiltered("proposal")`);
check("currentFiltered proposal", spec.objects.length === 36 && spec.cols.length > 5, spec.objects.length + " lignes");

// 5. Édition inline
console.log("\n== Édition inline ==");
run(`setEdit("03_Salary_Proposal_Agent", "PROP001", "Approval Status", "Approved");`);
const edited = run(`rows("03_Salary_Proposal_Agent").find(o => o["Case ID"] === "PROP001")["Approval Status"]`);
check("édition appliquée", edited === "Approved", edited);
check("édition persistée", (localStorageStub.getItem("mtnRewardEdits") || "").includes("Approved"));
run(`setEdit("03_Salary_Proposal_Agent", "PROP001", "Approval Status", null);`);
const reverted = run(`rows("03_Salary_Proposal_Agent").find(o => o["Case ID"] === "PROP001")["Approval Status"]`);
check("édition annulée", reverted === "Draft", reverted);
check("compteur éditions", run(`countEdits()`) === 0);

// 6. Fiche personne 360°
console.log("\n== Fiche personne ==");
run(`state.empId = "FIC10049";`);
const personHtml = run(`(TABS.find(x=>x.id==="person").view)()`);
check("fiche FIC10049 avec offre PROP001", personHtml.includes("Mariama Adebayo") && personHtml.includes("PROP001"));
const sections = run(`(() => { const emp = rows("02_Employee_Master").find(e=>e["Employee ID"]==="FIC10049");
  const offers = rows("Offer Recap Master").filter(o=>o["Emp ID"]==="FIC10049");
  return personSections(emp, offers, [], [], []); })()`);
check("sections fiche personne", sections.length >= 2, sections.length + " sections");

// 7. Copilot
console.log("\n== Copilot ==");
const a1 = run(`copilotAnswer("How much budget is required to move all employees to 90% compa-ratio?")`);
check("copilot budget 90% compa", a1.includes("$") && a1.includes("90%"), a1.slice(0, 80));
const a2 = run(`copilotAnswer("Who is below market in Cameroon?")`);
check("copilot below market Cameroon", a2.includes("compa-ratio") && a2.includes("<table"));
const a3 = run(`copilotAnswer("What is the salary range for Senior Manager Procurement Dubai?")`);
check("copilot range SM Procurement Dubai", a3.includes("P25") || a3.includes("Dubai"));
const a4 = run(`copilotAnswer("top retention risks")`);
check("copilot retention", a4.includes("Top") && a4.includes("rétention"));
run(`state.decisionResult=analyzeRewardCase({ country:"Congo B", candidateType:"Internal", scenario:"Counter-offer", salary:39000000, grade:"Manager", family:"Digital", gender:"Female" });`);
const a5 = run(`copilotAnswer("pourquoi ce cas est une exception et quel est le benchmark métier ?")`);
check("copilot contextuel sur le cas actif", a5.includes("Analyse du cas courant") && a5.includes("Benchmark pays") && a5.includes("USD"), a5.slice(0, 100));
const a6 = run(`copilotAnswer("résume le batch et la file d'exceptions")`);
check("copilot contextuel sur le batch", a6.includes("Analyse en masse") && a6.includes("exceptions"), a6.slice(0, 100));

// 8. Narrative decision card
console.log("\n== Decision card ==");
const narr = run(`narrativeFor(rows("Offer Recap Master")[0])`);
check("narrative générée", narr.includes("Recommandation IA") && narr.includes("PROP001"));

// 9. Ingestion Excel
console.log("\n== Ingestion Excel (upload simulé) ==");
const buf = fs.readFileSync(path.join(__dirname, "..", "AI_Reward_Agent_Practice_Templates.xlsx"));
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const n = run(`ingestWorkbook(${JSON.stringify(Array.from(new Uint8Array(ab)))}.reduce((b,v,i)=>(b[i]=v,b), new Uint8Array(${ab.byteLength})).buffer, "test-upload.xlsx")`);
check("onglets ingérés", n >= 12, n + " onglets");
const empAfter = run(`rows("02_Employee_Master").length`);
check("Employee Master rechargé (108 employés)", empAfter === 108, empAfter + " lignes");

// 10. Config
console.log("\n== Configuration ==");
run(`CONFIG.targetCompa = 0.95; saveConfig();`);
check("config persistée", localStorageStub.getItem("mtnRewardConfig").includes("0.95"));
const planHtml = run(`(TABS.find(x=>x.id==="planning").view)()`);
check("planning reflète le seuil 95%", planHtml.includes("95%"));

// 11. Agent conversationnel — paramétrage
console.log("\n== Agent conversationnel ==");
check("settings par défaut", run(`state.agent.model`) === "gpt-4o-mini" && run(`state.agent.useAI`) === true);
run(`state.agent.useAI = false;`);
const copHtml = run(`(TABS.find(x=>x.id==="copilot").view)()`);
check("badge 'Mode local' quand useAI=false", copHtml.includes("Mode local"));
check("panneau paramètres présent", copHtml.includes("data-agent=") && copHtml.includes("gpt-4o-mini"));
check("cartes Q&A cliquables", copHtml.includes("qa-card clickable") && (copHtml.match(/data-prompt=/g) || []).length >= 36, (copHtml.match(/data-prompt=/g) || []).length + " cartes");
run(`state.agent.useAI = true;`);
check("contexte agent construit", run(`buildAgentContext()`).includes("offer_recap") && run(`JSON.parse(buildAgentContext()).config.targetCompa`) === 0.95);
run(`CONFIG.targetCompa = 0.90; saveConfig();`);

// 11b. NLP — extraction d'entités et intentions
console.log("\n== NLP ==");
const ent1 = run(`extractEntities("budget pour amener à 90% compa au Cameroon")`);
check("intent budget_compa + pays + %", ent1.intent === "budget_compa" && ent1.country === "Cameroon" && Math.abs(ent1.pct - 0.9) < 1e-9, JSON.stringify(ent1));
const ent2 = run(`extractEntities("montre-moi le cas PROP001")`);
check("intent person + ID", ent2.intent === "person" && ent2.id === "PROP001", JSON.stringify(ent2));
const ent3 = run(`extractEntities("recommended hiring range for Technology Manager in Ghana")`);
check("intent hiring_range + famille/niveau/pays", ent3.intent === "hiring_range" && ent3.family === "Technology" && ent3.level === "Manager" && ent3.country === "Ghana", JSON.stringify(ent3));
const ent4 = run(`extractEntities("employés plus de 10% sous la médiane à Rwanda")`);
check("intent equity + %", ent4.intent === "equity" && Math.abs(ent4.pct - 0.10) < 1e-9, JSON.stringify(ent4));
const nlpOut = run(`copilotNLP("employés plus de 10% sous la médiane à Rwanda")`);
check("réponse NLP equity avec chips", nlpOut.includes("nlp-chips") && nlpOut.includes("Intention : equity"), nlpOut.slice(0, 90));

// 11c. Markdown — rendu des réponses OpenAI
console.log("\n== Markdown ==");
const mdBold = run(`mdToHtml("Voici **Mariama Adebayo** en gras.")`);
check("gras", mdBold.includes("<strong>Mariama Adebayo</strong>"), mdBold);

const mdList = run(`mdToHtml("Liste :\\n- **Mariama**\\n  - **Pays** : Congo B\\n  - **Niveau** : Manager\\n- **Zainab**")`);
check("liste imbriquée dans le <li> parent", mdList.includes("<li><strong>Mariama</strong><ul>") && mdList.includes("<li><strong>Pays</strong> : Congo B</li>") && mdList.includes("</ul></li><li><strong>Zainab</strong></li></ul>"), mdList);

const mdLoose = run(`mdToHtml("1. **Omar**\\n   - Score : 42\\n\\n2. **Ayo**\\n   - Score : 37")`);
check("liste numérotée lâche = une seule <ol>", mdLoose.split("<ol>").length === 2 && mdLoose.includes("<li><strong>Omar</strong>") && mdLoose.includes("<li><strong>Ayo</strong>"), mdLoose);

const mdPara = run(`mdToHtml("Ligne un.\\n\\nLigne deux.")`);
check("paragraphes séparés", mdPara === "<p>Ligne un.</p><p>Ligne deux.</p>", mdPara);

const mdHead = run(`mdToHtml("## Gouvernance\\nTexte.")`);
check("titre", mdHead.includes("<h4>Gouvernance</h4>") && mdHead.includes("<p>Texte.</p>"), mdHead);

const mdTable = run(`mdToHtml("| Pays | Coût |\\n| --- | --- |\\n| Ghana | 12 |")`);
check("tableau markdown", mdTable.includes("<table class=\"data\">") && mdTable.includes("<th>Pays</th>") && mdTable.includes("<td>Ghana</td>"), mdTable.slice(0, 80));

const mdCode = run(`mdToHtml("Avant\\n\\n\\u0060\\u0060\\u0060js\\nconst x = 1;\\n\\u0060\\u0060\\u0060")`);
check("bloc de code", mdCode.includes("<pre><code>const x = 1;</code></pre>"), mdCode);

const mdXss = run(`mdToHtml("<img src=x onerror=alert(1)> et **gras**")`);
check("HTML du modèle neutralisé", !mdXss.includes("<img") && mdXss.includes("&lt;img") && mdXss.includes("<strong>gras</strong>"), mdXss);

const mdLink = run(`mdToHtml("Voir [la doc](https://example.com/x) ici.")`);
check("lien", mdLink.includes('href="https://example.com/x"') && mdLink.includes('rel="noopener noreferrer"'), mdLink);

// 11d. Conversation — fil et historique
console.log("\n== Conversation ==");
run(`state.chat = [];`);
check("fil vide au départ", run(`(TABS.find(x=>x.id==="copilot").view)()`).includes("Nouvelle conversation"));
run(`state.chat.push({role:"user", text:"budget compa Ghana", html:"budget compa Ghana"});`);
run(`state.chat.push({role:"assistant", text:"reponse A", html:"<p>reponse A</p>"});`);
run(`state.chat.push({role:"user", text:"et au Nigeria ?", html:"et au Nigeria ?"});`);
run(`state.chat.push({role:"assistant", text:"reponse B", html:"<p>reponse B</p>"});`);
const chatHtml = run(`(TABS.find(x=>x.id==="copilot").view)()`);
check("fil rendu (2 échanges)", chatHtml.includes("2 échange(s)") && chatHtml.includes("msg-user") && chatHtml.includes("msg-bot"), "");
check("question et réponse présentes", chatHtml.includes("et au Nigeria ?") && chatHtml.includes("reponse B"));
const hist = run(`chatHistory()`);
check("historique envoyé au modèle — 4 messages ordonnés",
  hist.length === 4 && hist[0].role === "user" && hist[1].role === "assistant" && hist[3].content === "reponse B",
  JSON.stringify(hist.map((h) => h.role)));
const histCap = run(`chatHistory(1)`);
check("historique borné au dernier échange", histCap.length === 2 && histCap[0].content === "et au Nigeria ?", JSON.stringify(histCap.length));
run(`state.chat = [];`);

// 12. Reporting — sous-onglets
console.log("\n== Reporting analytique ==");
const anaHtml = run(`state.reportTab="analytics"; (TABS.find(x=>x.id==="exec").view)()`);
check("canvas analytics générés", anaHtml.includes("ch_country") && anaHtml.includes("ch_gov") && anaHtml.includes("ch_scatter"));
const expHtml = run(`state.reportTab="export"; (TABS.find(x=>x.id==="exec").view)()`);
check("6 rapports prêts à exporter", (expHtml.match(/data-report="/g) || []).length === 6, (expHtml.match(/data-report="/g) || []).length + " rapports");
run(`state.reportTab="overview";`);

console.log("\n" + (failures ? `${failures} ÉCHEC(S)` : "TOUS LES TESTS PASSENT"));
process.exit(failures ? 1 : 0);
