# -*- coding: utf-8 -*-
"""Simulador Playwright del Sankey (hito 0), con el dataset de Begudes Nord.

Carga el bundle de la última build de prueba (.tmp/drop/visual.js) con el host simulado de harness.py y dataViews
categorical construidos desde Sankey_Dataset.xlsx (agregados como los entrega Power BI). No sustituye a Desktop:
identidades reales, marcadores, menús, drill y licencia solo se ven allí.

Uso:  node build-test.js        && python tools/simulador/sim_sankey.py
      node build-test.js --free && python tools/simulador/sim_sankey.py free
Capturas en tools/simulador/capturas/ (no se versionan).
"""
import asyncio, io, json, os, re, sys
import pandas as pd
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
DROP = os.path.join(ROOT, ".tmp", "drop")
OUT = os.path.join(HERE, "capturas")
MODE = sys.argv[1] if len(sys.argv) > 1 else "pro"
GUID = json.load(io.open(os.path.join(DROP, "pbiviz.json"), encoding="utf-8"))["visual"]["guid"]
_h = io.open(os.path.join(HERE, "harness.py"), encoding="utf-8").read()
STUB = re.search(r'STUB = r"""(.*?)"""', _h, re.S).group(1).replace(
    "createSelectionManager(){ return { select(){ return Promise.resolve([]); }, clear(){ return Promise.resolve(); }, getSelectionIds(){ return []; }",
    "createSelectionManager(){ let cur = []; return { select(ids,m){ cur = ids.slice(); (window.__sel = window.__sel || []).push(ids.length); return Promise.resolve(cur); }, clear(){ cur = []; (window.__sel = window.__sel || []).push(0); return Promise.resolve(); }, getSelectionIds(){ return cur; }").replace(
    # Como Desktop con varias columnas en categories: identity[i] es la de la FILA i entera, no la del valor de la columna
    # (Donut 25-11, Sankey 07-12). Con la clave columna=valor el simulador no veía que Girona filtraba una sola fila.
    "withCategory(c,i){ k.push(c.source.queryName+'='+c.values[i]); return this; }",
    "withCategory(c,i){ if (!k.includes('row'+i)) k.push('row'+i); return this; }")
assert "k.push('row'+i)" in STUB and "let cur" in STUB

XL = os.path.join(ROOT, "Sankey_Dataset.xlsx")


def src(name, role, measure=False, fmt=None):
    s = {"displayName": name, "queryName": ("Sum(T." + name + ")") if measure else "T." + name, "roles": {role: True}, "type": {"numeric": True} if measure else {"text": True}}
    if measure: s["isMeasure"] = True
    if fmt: s["format"] = fmt
    return s


def dv(df, cols, value, objects=None, hl=None, fmt="#,0"):
    """cols: [(columna, rol)] en el orden en que Power BI las manda. Agrega como Power BI (una fila por combinación)."""
    keys = [c for c, _ in cols]
    g = df.copy()
    for k in keys: g[k] = g[k].astype(object).where(g[k].notna(), None)
    g = g.groupby(keys, sort=False, dropna=False)[value].sum().reset_index()
    cats = [{"source": src(c, r), "values": [None if (v is None or (isinstance(v, float) and v != v)) else str(v) for v in g[c]]} for c, r in cols]
    val = {"source": src(value, "values", True, fmt), "values": [float(x) for x in g[value]]}
    if hl is not None: val["highlights"] = [float(x) * hl(r) for x, r in zip(g[value], g.to_dict("records"))]
    return {"metadata": {"columns": [c["source"] for c in cats] + [val["source"]], "objects": objects or {}},
            "categorical": {"categories": cats, "values": [val]}}


PARES = pd.read_excel(XL, sheet_name="Pares")
ETAPAS = pd.read_excel(XL, sheet_name="Etapas")
BAL = pd.read_excel(XL, sheet_name="Balance")
BALP = pd.read_excel(XL, sheet_name="Balance pérdida")


def d_pairs(**kw): return dv(PARES, [("Origen", "source"), ("Destino", "target")], "Valor", **kw)
def d_stages(**kw): return dv(ETAPAS, [("Canal", "stages"), ("Región", "stages"), ("Familia", "stages")], "Valor", **kw)
def d_bal(df=BAL, **kw): return dv(df, [("Concepto", "concept")], "Importe", **kw)


async def page(browser, W, H, opts):
    pg = await browser.new_page(viewport={"width": W, "height": H}, device_scale_factor=1.5)
    errs = []
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errs.append(str(e)))
    await pg.set_content(f"<html><body style='margin:0;background:#FFFFFF'><div id='host' style='position:relative;width:{W}px;height:{H}px;overflow:hidden'></div></body></html>")
    await pg.add_style_tag(path=os.path.join(DROP, "visual.css"))
    await pg.add_script_tag(content=STUB)
    await pg.add_script_tag(path=os.path.join(DROP, "visual.js"))
    await pg.evaluate("([g, o]) => { window.__v = powerbi.visuals.plugins[g].create({ element: document.getElementById('host'), host: __mkHost(o) }); }", [GUID, opts])
    return pg, errs


async def update(pg, d, W, H, view=0):
    await pg.evaluate("([dv, W, H, vm]) => __v.update({ dataViews: dv ? [dv] : [], viewport: {width: W, height: H}, type: 2, operationKind: 0, viewMode: vm })",
                      [d, W, H, view])
    await pg.wait_for_timeout(300)


results = []


def check(name, ok, detail=""):
    results.append((name, ok))
    print(f"  [{'OK ' if ok else 'FALLA'}] {name}  {detail}")


TEXTS = """() => Array.from(document.querySelectorAll('svg text')).filter(t => !t.closest('.tcsk-guide')).map(t => ({ t: t.textContent, r: t.getBoundingClientRect().toJSON(), ff: t.getAttribute('font-family') || '' }))"""


async def scene(b, name, d, W, H, opts=None, view=0, extra=None):
    pg, errs = await page(b, W, H, opts or {})
    await update(pg, d, W, H, view)
    await pg.screenshot(path=os.path.join(OUT, name + ".png"))
    tt = await pg.evaluate(TEXTS)
    out = [x["t"] for x in tt if x["r"]["width"] > 0 and (x["r"]["left"] < -1 or x["r"]["top"] < -1 or x["r"]["right"] > W + 1 or x["r"]["bottom"] > H + 1)]
    ell = [x["t"] for x in tt if "…" in (x["t"] or "")]
    sinf = [x["t"] for x in tt if not x["ff"].strip()]
    ev = await pg.evaluate("() => __ev.join('')")
    note = await pg.evaluate("() => { const n = document.querySelector('.tcsk-note'); return n && getComputedStyle(n).display !== 'none' ? (n.getAttribute('aria-label') || n.textContent) : ''; }")
    check(f"{name}: render 1:1, sin errores, textos dentro, sin «…», con font-family", ev == "SF" and not errs and not out and not ell and not sinf,
          f"ev={ev} fuera={out[:3]} elipsis={ell[:3]} sin_fuente={sinf[:3]} {errs[:2]}")
    r = None
    if extra: r = await extra(pg)
    await pg.close()
    return note, r


SIZES = [(300, 200), (600, 350), (1200, 700)]


async def run(b):
    lic = {"license": True} if MODE == "free" else {}
    for W, H in SIZES:
        tag = f"{W}x{H}"
        n1, _ = await scene(b, f"pares_{tag}", d_pairs(), W, H, lic)
        n2, _ = await scene(b, f"etapas_{tag}", d_stages(), W, H, lic)
        n3, _ = await scene(b, f"balance_{tag}", d_bal(), W, H, lic)
        if W == 1200:
            print("    línea de estado pares:", n1)
            print("    línea de estado etapas:", n2)
            print("    línea de estado balance:", n3)
            check("pares: cuenta ceros, negativos y descuadres", "Zeros not drawn: 1" in n1 and "Negatives excluded: 1" in n1, n1)
            check("balance: línea de cuadre", "Income 11.5K −" in n3 and "Result 780" in n3, n3)

    # Estructura del modelo (pares): ciclo como retorno, A→A como bucle, salto de etapa con nodo ficticio.
    async def estructura(pg):
        return await pg.evaluate("""() => ({
            flows: document.querySelectorAll('g.tcsk-flow').length,
            nodes: document.querySelectorAll('g.tcsk-node').length,
            back: Array.from(document.querySelectorAll('g.tcsk-flow path.tcsk-rib')).filter(p => p.getAttribute('fill') === 'none').length,
            arrows: document.querySelectorAll('.tcsk-arrow').length,
            labels: Array.from(document.querySelectorAll('.tcsk-labels text')).map(t => t.textContent) })""")
    _, r = await scene(b, "pares_estructura", d_pairs(), 1200, 700, lic, extra=estructura)
    # 14 cintas positivas (16 filas − cero − negativo), 2 retornos (ciclo + A→A) con flecha en Auto.
    check("pares: 14 cintas, 9 nodos (Merma solo tiene un negativo), 2 retornos con flecha", r["flows"] == 14 and r["nodes"] == 9 and r["back"] == 2 and r["arrows"] == 2, str({k: r[k] for k in ("flows", "nodes", "back", "arrows")}))

    # Etapas: (Blank) como nodo por defecto; con «Skip» la fila sin región salta de Canal a Familia.
    async def blanks(pg):
        return await pg.evaluate("() => Array.from(document.querySelectorAll('g.tcsk-node')).some(g => (g.getAttribute('aria-label') || '').startsWith('(Blank)'))")
    _, hasBlank = await scene(b, "etapas_blank", d_stages(), 1200, 700, lic, extra=blanks)
    check("etapas: la fila sin región sale como (Blank)", hasBlank)
    _, hasBlank2 = await scene(b, "etapas_skip", d_stages(objects={"order": {"blankStage": "skip"}}), 1200, 700, lic, extra=blanks)
    check("etapas: con Skip no hay nodo (Blank)", not hasBlank2)

    # Balance con pérdida: nodo Loss a la izquierda, sin Result.
    async def perdida(pg):
        return await pg.evaluate("() => Array.from(document.querySelectorAll('.tcsk-labels text')).map(t => t.textContent)")
    n, labs = await scene(b, "balance_perdida_1200x700", d_bal(BALP), 1200, 700, lic, extra=perdida)
    check("balance con pérdida: Loss y Total, sin Result", "Loss" in labs and "Total" in labs and "Result" not in labs, str(labs[:6]) + " | " + n)

    # Hover y clic: sin eventos de render nuevos (1:1), selección con ids.
    async def interaccion(pg):
        await pg.hover("g.tcsk-node[data-ci='1'][data-ri='1']")
        await pg.wait_for_timeout(100)
        traces = await pg.evaluate("() => document.querySelectorAll('.tcsk-trace').length")
        await pg.screenshot(path=os.path.join(OUT, "etapas_hover_rastreo.png"))
        await pg.click("g.tcsk-node")
        await pg.wait_for_timeout(100)
        await pg.mouse.move(2, 2)
        await pg.wait_for_timeout(100)
        return await pg.evaluate("() => ({ ev: __ev.join(''), sel: window.__sel || [], tips: __tips.length })"), traces
    _, (r, traces) = await scene(b, "etapas_hover", d_stages(), 1200, 700, lic, extra=interaccion)
    check("hover y clic sin eventos de render (SF), rastreo parcial dibujado, select con ids", r["ev"] == "SF" and traces > 0 and r["sel"] and r["sel"][0] >= 1 and r["tips"] > 0,
          f"{r} trazas={traces}")

    # Selección: el nodo Girona y la cinta Horeca → Barcelona pasan la identidad de TODAS sus filas.
    async def seleccion(pg):
        out = {}
        for nombre, sel in (("Girona", "g.tcsk-node[aria-label^='Girona']"),):
            await pg.evaluate("() => { window.__sel = []; }")
            await pg.click(sel)
            await pg.wait_for_timeout(100)
            await pg.click(sel)
            await pg.wait_for_timeout(100)
            out[nombre] = await pg.evaluate("() => window.__sel.slice()")
            out[nombre + "_marcados"] = await pg.evaluate("() => document.querySelectorAll('g.tcsk-node').length")
            await pg.mouse.click(3, 300)
            await pg.wait_for_timeout(100)
        return out
    g = ETAPAS.groupby(["Canal", "Región", "Familia"], sort=False, dropna=False).size().reset_index()
    esperado = int((g["Región"] == "Girona").sum())
    _, rs = await scene(b, "etapas_seleccion", d_stages(), 1200, 700, lic, extra=seleccion)
    check(f"selección: el nodo Girona pasa sus {esperado} filas y un segundo clic la quita", rs["Girona"][:2] == [esperado, 0], str(rs))

    # Resaltado de Power BI (supportsHighlight): la mitad de Horeca resaltada.
    await scene(b, "etapas_resaltado", d_stages(hl=lambda rr: 0.5 if rr["Canal"] == "Horeca" else 0), 1200, 700, lic)
    # Alto contraste, estilo Pro, orden por cruces, estados vacíos.
    await scene(b, "etapas_altocontraste", d_stages(), 900, 520, dict(lic, hc=True))
    await scene(b, "etapas_crossings", d_stages(objects={"order": {"nodeOrder": "crossings"}}), 1200, 700, lic)
    await scene(b, "balance_boardroom", d_bal(objects={"style": {"template": "boardroom"}}), 1200, 700, lic, view=1)
    await scene(b, "vacio_landing", None, 900, 520, lic)
    half = d_pairs(); half["categorical"]["categories"] = half["categorical"]["categories"][:1]; half["metadata"]["columns"] = [half["metadata"]["columns"][0], half["metadata"]["columns"][2]]
    await scene(b, "vacio_falta_target", half, 900, 520, lic)

    # Free sin licencia: estilo Pro editando = vista previa con marca; en lectura, resultado gratis sin marca.
    if MODE == "free":
        async def wm(pg): return await pg.evaluate("() => getComputedStyle(document.querySelector('.tcviz-wm')).display")
        _, edit = await scene(b, "free_estilo_edicion", d_bal(objects={"style": {"template": "boardroom"}}), 900, 520, lic, view=1, extra=wm)
        _, read = await scene(b, "free_estilo_lectura", d_bal(objects={"style": {"template": "boardroom"}}), 900, 520, lic, view=0, extra=wm)
        check("free: marca de agua editando, nunca en lectura", edit == "flex" and read == "none", f"edición={edit} lectura={read}")


async def main():
    os.makedirs(OUT, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        await run(b)
        await b.close()
    bad = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(bad)}/{len(results)} OK" + (f" · fallan: {bad}" if bad else ""))


if __name__ == "__main__":
    asyncio.run(main())
