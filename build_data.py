#!/usr/bin/env python3
"""Convertit les classeurs Excel MTN AI Reward en `data.js` pour l'application web.

Usage:
    python3 build_data.py

Lit (depuis le dossier parent du projet, par défaut) :
    - AI_Reward_Agent_Practice_Templates.xlsx
    - MTN_Salary_Offer_Recap_AI_Reward (1).xlsx

Ecrit : data.js  (window.MTN_DATA = {...})
Re-lancer ce script après toute modification des fichiers Excel.
"""
import json
import sys
import warnings
from datetime import datetime, date
from pathlib import Path

import openpyxl

warnings.filterwarnings("ignore")

APP_DIR = Path(__file__).resolve().parent
ROOT = APP_DIR.parent

TEMPLATES_FILE = ROOT / "AI_Reward_Agent_Practice_Templates.xlsx"
OFFER_FILE = ROOT / "MTN_Salary_Offer_Recap_AI_Reward (1).xlsx"
OUT_FILE = APP_DIR / "data.js"

# Onglets "tabulaires" : ligne d'en-tête (1-based) et 1re ligne de données.
TABULAR = [
    "01_Country_Config",
    "02_Employee_Master",
    "03_Salary_Proposal_Agent",
    "04_Salary_Benchmarking_Agent",
    "05_Salary_Increase_Planning",
    "06_Pay_Equity_Agent",
    "07_Retention_Risk_Agent",
    "08_Reward_BP_Copilot_QA",
    "09_AI_Training_Dataset",
    "10_Data_Dictionary",
    "11_Source_Notes",
]

RAW_TEXT = ["00_ReadMe", "Guide"]


def cell_value(v):
    if v is None:
        return None
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, float) and v == int(v) and abs(v) < 1e15:
        return int(v)
    if isinstance(v, str):
        v = v.strip()
        return v if v else None
    return v


def parse_tabular(ws, header_row=2, include_groups=False):
    grid = [[cell_value(c) for c in row] for row in ws.iter_rows(values_only=True)]
    if len(grid) < header_row:
        return {"title": ws.title, "headers": [], "groups": [], "rows": []}
    headers = grid[header_row - 1]
    width = max(i for i, h in enumerate(headers) if h is not None) + 1
    headers = headers[:width]

    groups = []
    if include_groups and header_row >= 2:
        group_row = grid[header_row - 2][:width]
        current = None
        for g in group_row:
            current = g if g is not None else current
            groups.append(current)
    else:
        groups = [None] * width

    rows = []
    for r in grid[header_row:]:
        r = r[:width] + [None] * (width - len(r))
        if any(v is not None for v in r):
            rows.append(r)

    # En-têtes dupliqués -> suffixe
    seen = {}
    clean_headers = []
    for i, h in enumerate(headers):
        h = h if h is not None else f"Column {i + 1}"
        if h in seen:
            seen[h] += 1
            h = f"{h} ({seen[h]})"
        else:
            seen[h] = 1
        clean_headers.append(h)

    return {
        "title": grid[0][0] if grid and grid[0] else ws.title,
        "headers": clean_headers,
        "groups": groups,
        "rows": rows,
    }


def parse_raw_text(ws):
    lines = []
    for row in ws.iter_rows(values_only=True):
        parts = [str(cell_value(c)) for c in row if cell_value(c) is not None]
        if parts:
            lines.append(" | ".join(parts))
    return {"title": ws.title, "lines": lines}


def parse_exec_dashboard(ws):
    """Parse l'onglet Exec Dashboard du classeur Offer Recap."""
    grid = [[cell_value(c) for c in row] for row in ws.iter_rows(values_only=True)]
    get = lambda r, c: grid[r - 1][c - 1] if len(grid) >= r and len(grid[r - 1]) >= c else None

    kpis = []
    for lr, vr in ((5, 6), (8, 9)):
        for col in (2, 4, 6):
            label, value = get(lr, col), get(vr, col)
            if label is not None:
                kpis.append({"label": label, "value": value})

    offer_mix = []
    for r in range(15, 21):
        if get(r, 2) is not None:
            offer_mix.append({
                "reason": get(r, 2), "cases": get(r, 3),
                "cost": get(r, 4), "avgIncrease": get(r, 5),
            })

    segments = []
    for r in range(15, 20):
        if get(r, 5) is not None:
            segments.append({"segment": get(r, 5), "count": get(r, 6)})

    governance = []
    for r in (22, 23):
        if get(r, 10) is not None:
            governance.append({"decision": get(r, 10), "count": get(r, 11)})

    return {"kpis": kpis, "offerMix": offer_mix, "segments": segments, "governance": governance}


def main():
    if not TEMPLATES_FILE.exists() or not OFFER_FILE.exists():
        sys.exit("Fichiers Excel introuvables. Placez-les a la racine de /Users/admin/mtn.")

    wb = openpyxl.load_workbook(TEMPLATES_FILE, data_only=True)
    templates = {}
    for name in TABULAR:
        if name in wb.sheetnames:
            templates[name] = parse_tabular(wb[name], header_row=3)
        else:
            print(f"  ! onglet manquant: {name}")
    for name in RAW_TEXT:
        if name in wb.sheetnames:
            templates[name] = parse_raw_text(wb[name])

    wb2 = openpyxl.load_workbook(OFFER_FILE, data_only=True)
    offer = {
        "Offer Recap Master": parse_tabular(wb2["Offer Recap Master"], header_row=4, include_groups=True),
        "Exec Dashboard": parse_exec_dashboard(wb2["Exec Dashboard"]),
        "Guide": parse_raw_text(wb2["Guide"]),
    }

    payload = {
        "generatedAt": datetime.now().isoformat(timespec="seconds"),
        "sources": [TEMPLATES_FILE.name, OFFER_FILE.name],
        "templates": templates,
        "offer": offer,
    }

    js = "// Genere par build_data.py - ne pas editer a la main\n"
    js += "window.MTN_DATA = " + json.dumps(payload, ensure_ascii=False) + ";\n"
    OUT_FILE.write_text(js, encoding="utf-8")

    n_rows = sum(len(s.get("rows", [])) for s in templates.values())
    print(f"OK -> {OUT_FILE.name}")
    print(f"  templates : {len(templates)} onglets, {n_rows} lignes")
    print(f"  offer     : {len(offer['Offer Recap Master']['rows'])} cas, {len(offer['Exec Dashboard']['kpis'])} KPIs")


if __name__ == "__main__":
    main()
