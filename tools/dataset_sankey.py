# -*- coding: utf-8 -*-
"""Construye Sankey_Dataset.xlsx con el caso Begudes Nord (distribuidora de bebidas, ficticio).

Hojas:
  Pares          Origen, Destino, Valor (miles de litros): plantas → almacenes → canales, con un ciclo (devoluciones
                 que vuelven al almacén), un A→A (reubicación interna), un cero, un negativo y un salto de etapa
                 (Planta Reus → Tiendas propias sin pasar por almacén).
  Etapas         Canal, Región, Familia, Valor (ventas netas, miles de €), con una fila sin región (Blank) y un cero.

  python tools/dataset_sankey.py      (escribe Sankey_Dataset.xlsx en la raíz del repo)
"""
import os
import random

import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
random.seed(20261207)

PARES = [
    ("Planta Lleida", "Almacén Central", 4200),
    ("Planta Lleida", "Almacén Girona", 1800),
    ("Planta Reus", "Almacén Central", 2600),
    ("Planta Reus", "Tiendas propias", 350),        # salto de etapa
    ("Almacén Central", "Horeca", 2900),
    ("Almacén Central", "Retail", 2700),
    ("Almacén Central", "Online", 650),
    ("Almacén Central", "Almacén Central", 300),    # A→A: reubicación interna
    ("Almacén Girona", "Horeca", 900),
    ("Almacén Girona", "Retail", 800),
    ("Almacén Girona", "Tiendas propias", 100),
    ("Horeca", "Devoluciones", 180),
    ("Retail", "Devoluciones", 120),
    ("Devoluciones", "Almacén Central", 260),       # ciclo: vuelve al almacén
    ("Online", "Retail", 0),                        # cero: no se dibuja, se cuenta
    ("Almacén Girona", "Merma", -40),               # negativo: se excluye y se cuenta
]

CANALES = {"Horeca": 0.46, "Retail": 0.41, "Online": 0.13}
REGIONES = {"Barcelona": 0.48, "Girona": 0.17, "Lleida": 0.15, "Tarragona": 0.20}
FAMILIAS = {"Aguas": 0.22, "Refrescos": 0.31, "Cervezas": 0.29, "Zumos": 0.10, "Café": 0.08}
TOTAL = 11200



def main():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Pares"
    ws.append(["Origen", "Destino", "Valor"])
    for r in PARES:
        ws.append(list(r))
    ws = wb.create_sheet("Etapas")
    ws.append(["Canal", "Región", "Familia", "Valor"])
    for c, pc in CANALES.items():
        for r, pr in REGIONES.items():
            for f, pf in FAMILIAS.items():
                if c == "Online" and f == "Café" and r == "Lleida":
                    ws.append([c, r, f, 0])      # cero
                    continue
                v = TOTAL * pc * pr * pf * random.uniform(0.75, 1.25)
                ws.append([c, r, f, round(v, 1)])
    ws.append(["Online", None, "Café", 38.0])    # fila sin región: (Blank) / saltar / terminar
    out = os.path.join(ROOT, "Sankey_Dataset.xlsx")
    wb.save(out)
    print("escrito", out)


if __name__ == "__main__":
    main()
