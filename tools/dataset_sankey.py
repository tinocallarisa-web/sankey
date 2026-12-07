# -*- coding: utf-8 -*-
"""Construye Sankey_Dataset.xlsx con el caso Begudes Nord (distribuidora de bebidas, ficticio).

Hojas:
  Pares          Origen, Destino, Valor (miles de litros): plantas → almacenes → canales, con un ciclo (devoluciones
                 que vuelven al almacén), un A→A (reubicación interna), un cero, un negativo y un salto de etapa
                 (Planta Reus → Tiendas propias sin pasar por almacén).
  Etapas         Canal, Región, Familia, Valor (ventas netas, miles de €), con una fila sin región (Blank) y un cero.
  Balance        Concepto, Grupo, Importe con signo (miles de €): ventas positivas, costes negativos, resultado positivo.
  Balance pérdida  El mismo plan de cuentas en un año con pérdida.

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

BALANCE = [
    ("Ventas Horeca", "Ingresos", 5200), ("Ventas Retail", "Ingresos", 4800), ("Ventas Online", "Ingresos", 1200),
    ("Otros ingresos", "Ingresos", 300),
    ("Coste de mercancía", "Coste de ventas", -5600), ("Personal", "Gastos de explotación", -2300),
    ("Logística", "Gastos de explotación", -1250), ("Marketing", "Gastos de explotación", -700),
    ("Amortizaciones", "Gastos de explotación", -450), ("Gastos financieros", "Resultado financiero", -180),
    ("Impuesto de sociedades", "Impuestos", -240),
]
BALANCE_PERDIDA = [
    ("Ventas Horeca", "Ingresos", 3900), ("Ventas Retail", "Ingresos", 4100), ("Ventas Online", "Ingresos", 600),
    ("Otros ingresos", "Ingresos", 150),
    ("Coste de mercancía", "Coste de ventas", -5100), ("Personal", "Gastos de explotación", -2250),
    ("Logística", "Gastos de explotación", -1300), ("Marketing", "Gastos de explotación", -620),
    ("Amortizaciones", "Gastos de explotación", -470), ("Gastos financieros", "Resultado financiero", -210),
]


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
    for name, rows in (("Balance", BALANCE), ("Balance pérdida", BALANCE_PERDIDA)):
        ws = wb.create_sheet(name)
        ws.append(["Concepto", "Grupo", "Importe"])
        for r in rows:
            ws.append(list(r))
    out = os.path.join(ROOT, "Sankey_Dataset.xlsx")
    wb.save(out)
    print("escrito", out)


if __name__ == "__main__":
    main()
