# -*- coding: utf-8 -*-
"""Sankey_Dataset.xlsx: datos de ejemplo PÚBLICOS (revisor de Microsoft, quien empieza, .pbix de muestra).

Begudes Nord, distribuidora de bebidas ficticia. Columnas en inglés y parecidas a los pozos (guía muestra.md). Una hoja
por modo, todas con lo necesario para probar el Pro:
  Pairs      From, To, Volume (miles de litros), Budget: plantas → almacenes → canales, con un ciclo (devoluciones que
             vuelven al almacén), un A→A (reubicación), un cero, un negativo y un salto de etapa (Reus → tiendas propias).
  Stages     Channel, Zone, Region, Family, Sales (miles de €), Budget; Zone contiene Region (Node group → By field).
             Una fila sin región (Blank) y un cero.
  Migration  Customer, Month (fecha, día 1), Segment: 400 clientes × 12 meses de 2025, con altas y bajas durante el año.

Los datos del simulador (en español, con los nombres que esperan sus pruebas) son otros: tools/simulador/datos_sim.xlsx.

  python tools/datos_ejemplo.py
"""
import datetime, os, random
import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rnd = random.Random(20261210)

PAIRS = [
    ("Lleida Plant", "Central Warehouse", 4200),
    ("Lleida Plant", "Girona Warehouse", 1800),
    ("Reus Plant", "Central Warehouse", 2600),
    ("Reus Plant", "Own Stores", 350),               # salta la etapa de almacén
    ("Central Warehouse", "Hospitality", 2900),
    ("Central Warehouse", "Retail", 2700),
    ("Central Warehouse", "Online", 650),
    ("Central Warehouse", "Central Warehouse", 300), # A→A: reubicación interna
    ("Girona Warehouse", "Hospitality", 900),
    ("Girona Warehouse", "Retail", 800),
    ("Girona Warehouse", "Own Stores", 100),
    ("Hospitality", "Returns", 180),
    ("Retail", "Returns", 120),
    ("Returns", "Central Warehouse", 260),           # ciclo
    ("Online", "Retail", 0),                         # cero: no se dibuja, se cuenta
    ("Girona Warehouse", "Shrinkage", -40),          # negativo: se excluye y se cuenta
]

CHANNELS = {"Hospitality": 0.46, "Retail": 0.41, "Online": 0.13}
REGIONS = {"Barcelona": ("Coast", 0.48), "Tarragona": ("Coast", 0.20), "Girona": ("Inland", 0.17), "Lleida": ("Inland", 0.15)}
FAMILIES = {"Water": 0.22, "Soft drinks": 0.31, "Beer": 0.29, "Juice": 0.10, "Coffee": 0.08}
TOTAL = 11200

SEGMENTS = ["Bronze", "Silver", "Gold", "Platinum"]
# Probabilidad de pasar a cada segmento en un mes (casi todos se quedan donde están).
MOVE = {"Bronze": [0.93, 0.06, 0.01, 0.0], "Silver": [0.04, 0.90, 0.05, 0.01],
        "Gold": [0.01, 0.05, 0.90, 0.04], "Platinum": [0.0, 0.02, 0.06, 0.92]}


def budget(v):
    return round(v * rnd.uniform(0.86, 1.12), 1) if v > 0 else v


def main():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Pairs"
    ws.append(["From", "To", "Volume", "Budget"])
    for a, b, v in PAIRS:
        ws.append([a, b, v, budget(v)])

    ws = wb.create_sheet("Stages")
    ws.append(["Channel", "Zone", "Region", "Family", "Sales", "Budget"])
    for c, pc in CHANNELS.items():
        for r, (z, pr) in REGIONS.items():
            for f, pf in FAMILIES.items():
                if c == "Online" and f == "Coffee" and r == "Lleida":
                    ws.append([c, z, r, f, 0, 12.0])   # cero
                    continue
                v = round(TOTAL * pc * pr * pf * rnd.uniform(0.75, 1.25), 1)
                ws.append([c, z, r, f, v, budget(v)])
    ws.append(["Online", None, None, "Coffee", 38.0, 30.0])   # sin región: (Blank) / saltar / terminar

    ws = wb.create_sheet("Migration")
    ws.append(["Customer", "Month", "Segment"])
    months = [datetime.date(2025, m, 1) for m in range(1, 13)]
    for k in range(1, 401):
        first = 0 if k <= 340 else rnd.randint(1, 10)                      # 60 altas durante el año
        last = 11 if rnd.random() > 0.12 else rnd.randint(first, 10)       # ~12 % de bajas
        seg = rnd.choices(SEGMENTS, [0.45, 0.30, 0.18, 0.07])[0]
        for m in range(first, last + 1):
            if m > first:
                seg = rnd.choices(SEGMENTS, MOVE[seg])[0]
            ws.append([f"C{k:04d}", months[m], seg])
    for row in ws.iter_rows(min_row=2, min_col=2, max_col=2):
        row[0].number_format = "yyyy-mm"

    out = os.path.join(ROOT, "Sankey_Dataset.xlsx")
    wb.save(out)
    print("escrito", out)


if __name__ == "__main__":
    main()
