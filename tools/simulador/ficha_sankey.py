# -*- coding: utf-8 -*-
"""Capturas para la ficha (assets/) del Sankey, con los datos PÚBLICOS en inglés (Sankey_Dataset.xlsx, Begudes Nord).

Tamaño de informe y dpr 3 (rechazo 100.3.2.2 del Treemap: texto legible), vista de lectura (sin la guía), sin la marca de la
build de prueba. La build _test fuerza Pro: ninguna imagen lleva la marca de agua «Pro preview».

    node build-test.js && python tools/simulador/ficha_sankey.py && python tools/gen_infographic.py
Salida: tools/simulador/capturas/ficha_*.png
"""
import asyncio, os, sys
import pandas as pd
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.argv = sys.argv[:1]
import sim_sankey as S   # STUB, DROP, GUID, src()

XL = os.path.join(ROOT, "Sankey_Dataset.xlsx")
PAIRS = pd.read_excel(XL, sheet_name="Pairs")
STAGES = pd.read_excel(XL, sheet_name="Stages")
MIGR = pd.read_excel(XL, sheet_name="Migration")
MIGR["Customers"] = 1


def dv(df, cols, value, cmp=None, objects=None, fmt="#,0", dates=()):
    """Como lo agrega Power BI: una fila por combinación; Value y, si hay, Comparison sumados con el mismo agrupado."""
    keys = [c for c, _ in cols]
    g = df.copy()
    for k in keys: g[k] = g[k].astype(object).where(g[k].notna(), None)
    meas = [value] + ([cmp] if cmp else [])
    g = g.groupby(keys, sort=False, dropna=False)[meas].sum().reset_index()
    cats = []
    for c, r in cols:
        s = S.src(c, r)
        if c in dates:
            s["type"] = {"dateTime": True}
            vals = [pd.Timestamp(v).strftime("%Y-%m-%dT00:00:00.000Z") for v in g[c]]
        else:
            vals = [None if v is None or (isinstance(v, float) and v != v) else str(v) for v in g[c]]
        cats.append({"source": s, "values": vals})
    values = [{"source": S.src(value, "values", True, fmt), "values": [float(x) for x in g[value]]}]
    if cmp: values.append({"source": S.src(cmp, "comparison", True, fmt), "values": [float(x) for x in g[cmp]]})
    d = {"metadata": {"columns": [c["source"] for c in cats] + [v["source"] for v in values]},
         "categorical": {"categories": cats, "values": values}}
    if objects: d["metadata"]["objects"] = objects
    return d


def d_pairs(**k): return dv(PAIRS, [("From", "source"), ("To", "target")], "Volume", **k)
def d_stages(cmp=False, **k): return dv(STAGES, [("Channel", "stages"), ("Region", "stages"), ("Family", "stages")], "Sales", cmp="Budget" if cmp else None, **k)
def d_migr(**k): return dv(MIGR, [("Customer", "entity"), ("Month", "period"), ("Segment", "state")], "Customers", dates=("Month",), **k)


async def shot(b, name, d, W, H, dpr=3, hover=None):
    pg = await b.new_page(viewport={"width": W, "height": H}, device_scale_factor=dpr)
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    await pg.set_content(f"<html><body style='margin:0;background:#FFFFFF'><div id='host' style='position:relative;width:{W}px;height:{H}px;overflow:hidden'></div></body></html>")
    await pg.add_style_tag(path=os.path.join(S.DROP, "visual.css"))
    await pg.add_style_tag(content=".tcsk-stamp{display:none!important}")
    await pg.add_script_tag(content=S.STUB)
    await pg.add_script_tag(path=os.path.join(S.DROP, "visual.js"))
    await pg.evaluate("([g, o]) => { window.__v = powerbi.visuals.plugins[g].create({ element: document.getElementById('host'), host: __mkHost(o) }); }", [S.GUID, {}])
    await pg.evaluate("([dv, W, H]) => __v.update({ dataViews: [dv], viewport: {width: W, height: H}, type: 2, operationKind: 0, viewMode: 0 })", [d, W, H])
    await pg.wait_for_timeout(500)
    if hover: await hover(pg)
    await pg.screenshot(path=os.path.join(S.OUT, name + ".png"))
    print(("  ok  " if not errs else "  ERR ") + name, errs[:1])
    await pg.close()


async def main():
    os.makedirs(S.OUT, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        # Imagen central de la infografía y Free/Pro con los mismos datos.
        await shot(b, "ficha_central", d_stages(), 700, 262)
        await shot(b, "ficha_free", d_stages(), 460, 330)
        await shot(b, "ficha_pro", d_stages(cmp=True), 500, 330)
        # Capturas: una idea cada una.
        await shot(b, "ficha_explain", d_stages(cmp=True), 760, 430)
        await shot(b, "ficha_migration", d_migr(objects={"flows": {"dotFlow": True}}), 680, 430)
        await shot(b, "ficha_pairs", d_pairs(), 680, 430)
        for t, (w, h) in {"l": (560, 330), "m": (360, 215), "s": (260, 180)}.items():
            await shot(b, "ficha_size_" + t, d_stages(), w, h)
        for st in ("ledger", "aurora"):
            await shot(b, "ficha_style_" + st, d_stages(objects={"style": {"template": st}}), 520, 470)
        await b.close()


if __name__ == "__main__":
    asyncio.run(main())
