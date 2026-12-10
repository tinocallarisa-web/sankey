# -*- coding: utf-8 -*-
"""Simulador Playwright del Sankey (hito 0), con el dataset de Begudes Nord.

Carga el bundle de la última build de prueba (.tmp/drop/visual.js) con el host simulado de harness.py y dataViews
categorical construidos desde tools/simulador/datos_sim.xlsx (agregados como los entrega Power BI). No sustituye a Desktop:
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

XL = os.path.join(HERE, "datos_sim.xlsx")  # datos internos del simulador (en español); el público es Sankey_Dataset.xlsx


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


def with_cmp(d, f, name="Presupuesto"):
    """Añade la medida de comparación (rol comparison): f(valor) por fila agregada."""
    vals = d["categorical"]["values"][0]["values"]
    c = {"source": src(name, "comparison", True, "#,0"), "values": [float(f(v)) for v in vals]}
    d["metadata"]["columns"].append(c["source"]); d["categorical"]["values"].append(c)
    return d


PARES = pd.read_excel(XL, sheet_name="Pares")
ETAPAS = pd.read_excel(XL, sheet_name="Etapas")


def d_pairs(**kw): return dv(PARES, [("Origen", "source"), ("Destino", "target")], "Valor", **kw)
def d_stages(**kw): return dv(ETAPAS, [("Canal", "stages"), ("Región", "stages"), ("Familia", "stages")], "Valor", **kw)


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
        if W == 1200:
            print("    línea de estado pares:", n1)
            print("    línea de estado etapas:", n2)
            check("pares: cuenta ceros, negativos y descuadres", "Zeros not drawn: 1" in n1 and "Negatives excluded: 1" in n1, n1)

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
    await scene(b, "etapas_boardroom", d_stages(objects={"style": {"template": "boardroom"}}), 1200, 700, lic, view=1)
    await scene(b, "vacio_landing", None, 900, 520, lic)
    half = d_pairs(); half["categorical"]["categories"] = half["categorical"]["categories"][:1]; half["metadata"]["columns"] = [half["metadata"]["columns"][0], half["metadata"]["columns"][2]]
    await scene(b, "vacio_falta_target", half, 900, 520, lic)

    # ── Migración (SPEC §4): primer estado contra último por entidad; altas «New», bajas «Lost»; selección = entidad entera ──
    MG = pd.read_csv(os.path.join(os.path.dirname(ROOT), "..", "test_visuales", "sankey", "migracion_600k.csv"), nrows=2400)
    MG["Clientes"] = 1
    num = MG["Cliente"].str[1:].astype(int)
    MG = MG[~((num <= 20) & (MG["Mes"] <= "2025-03")) & ~((num > 20) & (num <= 40) & (MG["Mes"] >= "2025-10"))]
    def d_mig(**kw): return dv(MG, [("Cliente", "entity"), ("Mes", "period"), ("Segmento", "state")], "Clientes", **kw)
    async def mig(pg):
        await pg.wait_for_timeout(50)
        labs = await pg.evaluate("() => Array.from(document.querySelectorAll('svg text')).map(t => t.textContent)")
        nodes = await pg.evaluate("() => Array.from(document.querySelectorAll('g.tcsk-node')).map(g => g.getAttribute('aria-label'))")
        await pg.evaluate("() => { window.__sel = []; }")
        await pg.click("g.tcsk-node[aria-label^='New']")
        await pg.wait_for_timeout(100)
        sel = await pg.evaluate("() => window.__sel.slice()")
        note = await pg.evaluate("() => { const n = document.querySelector('.tcsk-note'); return n ? (n.getAttribute('aria-label') || n.textContent) : ''; }")
        return labs, nodes, sel, note
    _, (labs, nodes, sel, note) = await scene(b, "migracion_1200x700", d_mig(), 1200, 700, lic, extra=mig)
    rows_new = int(MG[(MG["Cliente"].str[1:].astype(int) <= 20)].shape[0])
    check("migración: nodos New y Lost, columnas con el primer y el último mes", any(x.startswith("New") for x in nodes) and any(x.startswith("Lost") for x in nodes)
          and any("2025-01" in t for t in labs) and any("2025-12" in t for t in labs), str(nodes[:12]))
    check(f"migración: clic en New pasa las {rows_new} filas de sus 20 entidades", sel[:1] == [rows_new], str(sel))
    check("migración: sin «Zeros not drawn» por las filas que no representan a la entidad", "Zeros" not in (note or ""), note)
    for W, H in SIZES[:2]: await scene(b, f"migracion_{W}x{H}", d_mig(), W, H, lic)
    # Mes de tipo fecha que Desktop manda como texto ISO (09-12): cabeceras con fecha legible, no «2024-12-31T23:00:00.000Z».
    dd = d_mig()
    mc = dd["categorical"]["categories"][1]
    mc["source"]["type"] = {"dateTime": True}
    mc["values"] = [v + "-01T00:00:00.000Z" for v in mc["values"]]
    async def cab(pg): return await pg.evaluate("() => Array.from(document.querySelectorAll('svg text')).map(t => t.textContent).filter(t => t.includes('200'))")
    _, cabs = await scene(b, "migracion_fecha_iso", dd, 1200, 700, lic, extra=cab)
    check("migración: periodo fecha en texto ISO se escribe como fecha", cabs and not any("T00" in c or "Z " in c for c in cabs) and any("2025" in c for c in cabs), str(cabs[:3]))
    # Formato largo del modelo (Desktop 10-12: «Wednesday, January 01, 2025»): el visual lo acorta a «Jan 2025».
    mc["source"]["format"] = "dddd, MMMM dd, yyyy"
    _, cabs2 = await scene(b, "migracion_fecha_larga", dd, 1200, 700, lic, extra=cab)
    check("migración: cabecera de fecha corta aunque el modelo use fecha larga", any(c.startswith("Jan 2025") for c in cabs2) and any(c.startswith("Dec 2025") for c in cabs2)
          and not any("day" in c for c in cabs2), str(cabs2[:3]))

    # ── Dot flow (NET10, Pro): un punto por entidad dentro de su cinta; hover = la entidad; tope 5.000 ──
    DOTS = """() => { const ps = Array.from(document.querySelectorAll('.tcsk-dots path')); return {
        n: ps.reduce((t, p) => t + ((p.getAttribute('d') || '').match(/M/g) || []).length, 0),
        inFlows: !!document.querySelector('.tcsk-flows .tcsk-dots'),
        note: (document.querySelector('.tcsk-note') || {}).textContent || '' }; }"""
    ents = int(MG["Cliente"].nunique())
    async def puntos(pg):
        r = await pg.evaluate(DOTS)
        # Pasar el ratón por el centro del primer punto de la primera cinta: tooltip con el cliente y recorrido marcado.
        xy = await pg.evaluate("""() => { const p = document.querySelector('.tcsk-dots path'); const m = /M([\\d.]+),([\\d.]+)a([\\d.]+)/.exec(p.getAttribute('d'));
            const rc = document.querySelector('svg').getBoundingClientRect(); return [rc.left + Number(m[1]) + Number(m[3]), rc.top + Number(m[2])]; }""")
        await pg.evaluate("() => { __tips.length = 0; }")
        await pg.mouse.move(xy[0], xy[1])
        await pg.wait_for_timeout(80)
        r["tip"] = await pg.evaluate("() => __tips.length ? __tips[__tips.length - 1].map(i => i.displayName + '=' + i.value) : []")
        r["ring"] = await pg.evaluate("() => document.querySelectorAll('.tcsk-dothover circle').length")
        await pg.mouse.move(5, 5)
        await pg.wait_for_timeout(50)
        r["ringAfter"] = await pg.evaluate("() => document.querySelectorAll('.tcsk-dothover').length")
        return r
    if MODE != "free":
        _, r = await scene(b, "migracion_dotflow", d_mig(objects={"flows": {"dotFlow": True}}), 1200, 700, lic, extra=puntos)
        check(f"dot flow: un punto por entidad ({ents}) en la capa de cintas", r["n"] == ents and r["inFlows"], str({k: r[k] for k in ("n", "inFlows")}))
        check("dot flow: hover en un punto da el cliente y marca su recorrido; al salir se quita",
              any(t.startswith("Cliente=C") for t in r["tip"]) and r["ring"] == 1 and r["ringAfter"] == 0, str(r["tip"]) + f" ring={r['ring']}/{r['ringAfter']}")
        # Página escalada con CSS («Ajustar a la página» de Power BI, zoom): el ratón tiene que dar con el mismo punto.
        async def puntos_zoom(pg):
            await pg.evaluate("() => { const h = document.getElementById('host') || document.body.firstElementChild; h.style.transformOrigin = '0 0'; h.style.transform = 'scale(0.6)'; }")
            await pg.wait_for_timeout(50)
            xy = await pg.evaluate("""() => { const p = document.querySelectorAll('.tcsk-dots path')[0]; const ms = [...p.getAttribute('d').matchAll(/M([\\d.]+),([\\d.]+)a([\\d.]+)/g)];
                const m = ms[Math.floor(ms.length / 2)]; const x = Number(m[1]) + Number(m[3]), y = Number(m[2]);
                const pt = p.ownerSVGElement.createSVGPoint(); pt.x = x; pt.y = y; const q = pt.matrixTransform(p.getScreenCTM()); return [q.x, q.y, x, y]; }""")
            await pg.mouse.move(xy[0], xy[1])
            await pg.wait_for_timeout(80)
            ring = await pg.evaluate("() => { const c = document.querySelector('.tcsk-dothover circle'); return c ? [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))] : null; }")
            return {"want": xy[2:], "ring": ring}
        _, rz = await scene(b, "migracion_dotflow_zoom", d_mig(objects={"flows": {"dotFlow": True}}), 1200, 700, lic, extra=puntos_zoom)
        check("dot flow con la página escalada (0,6): el ratón da con el punto que tiene debajo",
              rz["ring"] is not None and abs(rz["ring"][0] - rz["want"][0]) < 1 and abs(rz["ring"][1] - rz["want"][1]) < 1, str(rz))
        _, r1 = await scene(b, "migracion_dotflow_300x200", d_mig(objects={"flows": {"dotFlow": True}}), 300, 200, lic, extra=lambda pg: pg.evaluate(DOTS))
        check("dot flow a 300×200: también dibuja todos los puntos", r1["n"] == ents, str(r1["n"]))
        # Determinista: misma posición en dos dibujos (sale del nombre de la entidad).
        d1 = await scene(b, "migracion_dotflow_bis", d_mig(objects={"flows": {"dotFlow": True}}), 1200, 700, lic,
                         extra=lambda pg: pg.evaluate("() => Array.from(document.querySelectorAll('.tcsk-dots path')).map(p => p.getAttribute('d')).join('|')"))
        d2 = await scene(b, "migracion_dotflow_bis2", d_mig(objects={"flows": {"dotFlow": True}}), 1200, 700, lic,
                         extra=lambda pg: pg.evaluate("() => Array.from(document.querySelectorAll('.tcsk-dots path')).map(p => p.getAttribute('d')).join('|')"))
        check("dot flow: los puntos no se mueven entre dibujos", d1[1] == d2[1] and len(d1[1]) > 100, str(len(d1[1])))
        # Tope: más de 5.000 entidades → apagado y la línea de estado lo dice.
        MGB = pd.read_csv(os.path.join(os.path.dirname(ROOT), "..", "test_visuales", "sankey", "migracion_600k.csv"), nrows=72000)
        MGB["Clientes"] = 1
        db = dv(MGB, [("Cliente", "entity"), ("Mes", "period"), ("Segmento", "state")], "Clientes", objects={"flows": {"dotFlow": True}})
        nt, r2 = await scene(b, "migracion_dotflow_tope", db, 1200, 700, lic, extra=lambda pg: pg.evaluate(DOTS))
        check(f"dot flow: con {MGB['Cliente'].nunique()} entidades se apaga y lo dice", r2["n"] == 0 and "5,000" in nt, nt)
    else:
        _, r = await scene(b, "free_dotflow_lectura", d_mig(objects={"flows": {"dotFlow": True}}), 1200, 700, lic, view=0, extra=lambda pg: pg.evaluate(DOTS))
        check("free en lectura: Dot flow no se dibuja", r["n"] == 0, str(r))

    # ── Hito 1: orden guardado, arrastre, ancho mínimo y color por etapa ──
    COL0 = """() => Array.from(document.querySelectorAll("g.tcsk-node[data-ci='0']")).sort((a, b) => a.getBoundingClientRect().y - b.getBoundingClientRect().y).map(g => g.getAttribute('aria-label').split(',')[0])"""
    SAVED = "() => __persist.map(c => c.merge[0].properties.saved).filter(Boolean)"

    # Custom: al entrar sin orden guardado se guarda el que se ve; arrastrar Online por encima de Horeca lo sube y lo guarda,
    # sin selección y sin eventos de render nuevos.
    async def arrastre(pg):
        await pg.wait_for_timeout(600)
        cap = await pg.evaluate(SAVED)
        c = await pg.evaluate("""() => { const r = document.querySelector("g.tcsk-node[aria-label^='Online'] rect").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }""")
        top = await pg.evaluate("""() => document.querySelector("g.tcsk-node[aria-label^='Horeca'] rect").getBoundingClientRect().y""")
        await pg.evaluate("() => { window.__sel = []; }")
        await pg.mouse.move(c[0], c[1]); await pg.mouse.down()
        await pg.mouse.move(c[0], top - 10, steps=8); await pg.mouse.up()
        await pg.wait_for_timeout(600)
        await pg.screenshot(path=os.path.join(OUT, "etapas_custom_arrastre.png"))
        return {"cap": len(cap), "saved": json.loads((await pg.evaluate(SAVED))[-1]), "order": await pg.evaluate(COL0),
                "sel": await pg.evaluate("() => window.__sel"), "ev": await pg.evaluate("() => __ev.join('')")}
    _, r = await scene(b, "etapas_custom", d_stages(objects={"order": {"nodeOrder": "custom"}}), 1200, 700, lic, view=1, extra=arrastre)
    s0 = [k for k in r["saved"] if k.startswith("s0")]
    check("custom: guarda el orden al entrar; arrastrar sube Online, lo guarda, sin selección ni render nuevo",
          r["cap"] >= 1 and r["order"][0] == "Online" and s0 and s0[0].endswith("Online") and not r["sel"] and r["ev"] == "SF", str(r["order"]) + " " + str(s0) + " ev=" + r["ev"])

    # Lock layout con orden por valor: si Online pasa a ser el mayor, sigue donde estaba al bloquear.
    async def bloqueo(pg):
        await pg.wait_for_timeout(600)
        before = await pg.evaluate(COL0)
        saved = (await pg.evaluate(SAVED))[-1]
        big = ETAPAS.copy(); big.loc[big["Canal"] == "Online", "Valor"] *= 10
        d2 = dv(big, [("Canal", "stages"), ("Región", "stages"), ("Familia", "stages")], "Valor",
                objects={"order": {"nodeOrder": "value", "lockLayout": True, "saved": saved}})
        await update(pg, d2, 1200, 700, 1)
        after = await pg.evaluate(COL0)
        d3 = dv(big, [("Canal", "stages"), ("Región", "stages"), ("Familia", "stages")], "Valor", objects={"order": {"nodeOrder": "value"}})
        await update(pg, d3, 1200, 700, 1)
        free = await pg.evaluate(COL0)
        return before, after, free
    _, (bef, aft, fr) = await scene(b, "etapas_lock", d_stages(objects={"order": {"nodeOrder": "value", "lockLayout": True}}), 1200, 700, lic, view=1, extra=bloqueo)
    check("lock layout: el orden no cambia al cambiar los datos (sin bloqueo, sí)", bef == aft and fr[0] == "Online" and bef[0] != "Online", f"{bef} → {aft} · sin bloqueo {fr}")

    # Ancho mínimo: las cintas finas se engordan con trazo discontinuo y la línea de estado lo cuenta.
    async def anchos(pg): return await pg.evaluate("() => document.querySelectorAll('.tcsk-wide').length")
    n, nw = await scene(b, "etapas_minwidth", d_stages(objects={"flows": {"minWidth": 6}}), 600, 350, lic, extra=anchos)
    check("ancho mínimo: cintas engordadas marcadas y contadas", nw > 0 and f"wider than their value: {nw}" in n, f"{nw} · {n}")

    # Color por primera etapa: las cintas que mezclan canales se pintan en franjas con el color de cada canal.
    async def franjas(pg):
        return await pg.evaluate("() => ({ flows: document.querySelectorAll('g.tcsk-flow').length, ribs: document.querySelectorAll('g.tcsk-flow .tcsk-rib').length })")
    _, r = await scene(b, "etapas_color_primera", d_stages(objects={"flows": {"colorBy": "first"}}), 1200, 700, lic, extra=franjas)
    check("color por primera etapa: cintas en franjas", r["ribs"] > r["flows"], str(r))
    await scene(b, "etapas_color_ultima", d_stages(objects={"flows": {"colorBy": "last"}}), 1200, 700, lic)

    # Flow bundling (NET05): las cintas que saltan columnas van juntas; render 1:1 y mismas cintas que sin haz.
    async def ncint(pg): return await pg.evaluate("() => document.querySelectorAll('g.tcsk-flow').length")
    _, c0 = await scene(b, "pares_sin_haz", d_pairs(), 1200, 700, lic, extra=ncint)
    _, c1 = await scene(b, "pares_haz", d_pairs(objects={"flows": {"bundle": "skipped"}}), 1200, 700, lic, extra=ncint)
    check("bundling en pares: mismas cintas con y sin haz", c0 == c1 and c1 > 0, f"{c0} / {c1}")
    for W, H in SIZES:
        await scene(b, f"etapas_haz_{W}x{H}", d_stages(objects={"flows": {"bundle": "skipped"}, "order": {"blankStage": "skip", "nodeOrder": "crossings"}}), W, H, lic)

    # ── Hito 1: agrupar pequeños y plegar ramas ──
    LABS = "() => Array.from(document.querySelectorAll('.tcsk-labels text')).map(t => t.textContent)"
    NOTE = "() => { const n = document.querySelector('.tcsk-note'); return n ? (n.getAttribute('aria-label') || n.textContent) : ''; }"
    async def agrupar(pg):
        out = {"labs0": await pg.evaluate(LABS), "note0": await pg.evaluate(NOTE)}
        await pg.click("g.tcsk-badge:not(.tcsk-badge-h)")
        await pg.wait_for_timeout(150)
        out["labs1"] = await pg.evaluate(LABS); out["note1"] = await pg.evaluate(NOTE)
        await pg.screenshot(path=os.path.join(OUT, "etapas_grupo_desplegado.png"))
        await pg.click("g.tcsk-badge:not(.tcsk-badge-h) >> nth=-1")
        await pg.wait_for_timeout(150)
        out["note2"] = await pg.evaluate(NOTE)
        out["ev"] = await pg.evaluate("() => __ev.join('')")
        return out
    _, r = await scene(b, "etapas_grupos", d_stages(objects={"clustering": {"mode": "small", "threshold": 15}}), 1200, 700, lic, extra=agrupar)
    groups0 = [x for x in r["labs0"] if x.startswith("Other (+")]
    # Al 15 %: Zumos y Café en Familia; en Región solo Lleida (un grupo de uno no se forma; (Blank) nunca se agrupa).
    check("agrupar: «Other (+2)» en Familia, desplegar y volver a agrupar, sin render nuevo",
          len(groups0) == 1 and "Nodes grouped: 2" in r["note0"] and "Nodes grouped" not in r["note1"] and "Nodes grouped: 2" in r["note2"] and r["ev"] == "SF",
          f"{groups0} · {r['note0']} → {r['note1']} → {r['note2']} ev={r['ev']}")

    async def plegar(pg):
        await pg.hover("g.tcsk-node[aria-label^='Barcelona']")
        await pg.click("g.tcsk-node[aria-label^='Barcelona'] g.tcsk-badge-h")
        await pg.wait_for_timeout(150)
        out = {"labs": await pg.evaluate(LABS), "note": await pg.evaluate(NOTE), "sel": await pg.evaluate("() => window.__sel || []")}
        await pg.screenshot(path=os.path.join(OUT, "etapas_rama_plegada.png"))
        await pg.click("g.tcsk-badge:not(.tcsk-badge-h)")
        await pg.wait_for_timeout(150)
        out["labs2"] = await pg.evaluate(LABS); out["ev"] = await pg.evaluate("() => __ev.join('')")
        return out
    _, r = await scene(b, "etapas_plegar", d_stages(), 1200, 700, lic, extra=plegar)
    fromL = [x for x in r["labs"] if x.startswith("From Barcelona")]
    check("plegar: Barcelona resume su rama en «From Barcelona (n)» y se despliega, sin selección ni render nuevo",
          fromL and "Branches collapsed: 1" in r["note"] and not [x for x in r["labs2"] if x.startswith("From ")] and not r["sel"] and r["ev"] == "SF",
          f"{fromL} · {r['note']} ev={r['ev']}")

    n, labs = await scene(b, "pares_grupos", d_pairs(objects={"clustering": {"mode": "small", "threshold": 10}}), 1200, 700, lic, extra=lambda pg: pg.evaluate(LABS))
    check("agrupar en pares: aparece un grupo y la línea de estado lo cuenta", any(x.startswith("Other (+") for x in labs) and "Nodes grouped:" in n,
          f"pares {[x for x in labs if x.startswith('Other')]} · {n}")

    # ── By field (Pro), recordar el estado y colores estables ──
    ZONA = {"Barcelona": "Costa", "Tarragona": "Costa", "Girona": "Interior", "Lleida": "Interior"}
    EZ = ETAPAS.copy(); EZ["Zona"] = EZ["Región"].map(ZONA)
    def d_zona(**kw): return dv(EZ, [("Canal", "stages"), ("Región", "stages"), ("Familia", "stages"), ("Zona", "nodeGroup")], "Valor", **kw)
    if MODE == "pro":
        async def campo(pg):
            out = {"labs0": await pg.evaluate(LABS), "note0": await pg.evaluate(NOTE)}
            await pg.click("g.tcsk-badge:not(.tcsk-badge-h)")
            await pg.wait_for_timeout(400)
            out["note1"] = await pg.evaluate(NOTE)
            out["persist"] = await pg.evaluate("() => __persist.map(c => c.merge[0]).filter(m => m.objectName === 'clustering').map(m => m.properties.state)")
            return out
        _, r = await scene(b, "etapas_por_campo", d_zona(objects={"clustering": {"mode": "field", "remember": True}}), 1200, 700, lic, view=1, extra=campo)
        zl = sorted(x for x in r["labs0"] if x.startswith(("Costa", "Interior")))
        check("by field: Región agrupada en Costa (+2) e Interior (+2); desplegar uno guarda el estado",
              zl == ["Costa (+2)", "Interior (+2)"] and "Nodes grouped: 4" in r["note0"] and "Nodes grouped: 2" in r["note1"] and r["persist"],
              f"{zl} · {r['note0']} → {r['note1']} · persist={r['persist'][-1:] if r['persist'] else None}")
        st = r["persist"][-1] if r["persist"] else "{}"
        _, labs2 = await scene(b, "etapas_por_campo_recordado", d_zona(objects={"clustering": {"mode": "field", "remember": True, "state": st}}), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(LABS))
        z2 = [x for x in labs2 if x.startswith(("Costa", "Interior"))]
        check("remember: al abrir con el estado guardado, el grupo sigue desplegado", len(z2) == 1, str(z2))
        _, r3 = await scene(b, "etapas_por_campo_lectura", d_zona(objects={"clustering": {"mode": "field", "remember": True}}), 1200, 700, lic, view=0, extra=campo)
        check("remember en lectura: despliega pero no guarda nada en el informe (persistProperties solo editando)",
              "Nodes grouped: 2" in r3["note1"] and not r3["persist"], f"{r3['note1']} · persist={r3['persist']}")
    else:
        n, labs = await scene(b, "free_por_campo_lectura", d_zona(objects={"clustering": {"mode": "field"}}), 1200, 700, lic, view=0, extra=lambda pg: pg.evaluate(LABS))
        check("free en lectura: By field no se aplica y la línea de estado lo dice",
              not [x for x in labs if x.startswith(("Costa", "Interior"))] and "not applied" in n, n)

    FILLS = """() => Object.fromEntries(Array.from(document.querySelectorAll('g.tcsk-node')).map(g => [g.getAttribute('aria-label').split(',')[0], g.querySelector('rect').getAttribute('fill')]))"""
    _, f0 = await scene(b, "etapas_colores_sin", d_stages(), 1200, 700, lic, extra=lambda pg: pg.evaluate(FILLS))
    _, f1 = await scene(b, "etapas_colores_con", d_stages(objects={"clustering": {"mode": "small", "threshold": 15}}), 1200, 700, lic, extra=lambda pg: pg.evaluate(FILLS))
    same = [k for k in f1 if k in f0 and not k.startswith("Other")]
    diff = [k for k in same if f0[k] != f1[k]]
    check("colores: agrupar no cambia el color de los demás nodos", same and not diff, f"distintos: {diff}")

    # ── Tamaño real de informe con nombres largos (alemán y finés) y Desktop en alemán ──
    LARGO = {"Horeca": "Gastronomiebetriebe", "Retail": "Einzelhandelsgeschäfte", "Online": "Verkkokauppa-asiakkaat",
             "Barcelona": "Nordrhein-Westfalen", "Girona": "Pohjois-Pohjanmaa", "Lleida": "Varsinais-Suomi", "Tarragona": "Mecklenburg-Vorpommern",
             "Aguas": "Mineralwasserflaschen", "Refrescos": "Erfrischungsgetränke", "Cervezas": "Oluet ja siiderit", "Zumos": "Fruchtsäfte", "Café": "Kaffeespezialitäten"}
    EL = ETAPAS.copy()
    for c in ("Canal", "Región", "Familia"): EL[c] = EL[c].map(lambda v: LARGO.get(v, v) if isinstance(v, str) else v)
    PL = PARES.copy()
    PLM = {"Planta Lleida": "Produktionswerk Lleida", "Planta Reus": "Tuotantolaitos Reus", "Almacén Central": "Zentrallagerhaus", "Almacén Girona": "Varastokeskus Girona",
           "Tiendas propias": "Eigene Filialgeschäfte", "Devoluciones": "Rücksendungen"}
    for c in ("Origen", "Destino"): PL[c] = PL[c].map(lambda v: PLM.get(v, LARGO.get(v, v)))
    OVER = """() => { const r = Array.from(document.querySelectorAll('svg text')).filter(t => !t.closest('.tcsk-guide') && t.getBoundingClientRect().width > 0).map(t => ({ t: t.textContent, b: t.getBoundingClientRect() }));
        const o = []; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i].b, b = r[j].b;
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 2 && b.top < a.bottom - 2) o.push(r[i].t + ' / ' + r[j].t); }
        return { n: r.length, o, labs: document.querySelectorAll('.tcsk-labels text').length }; }"""
    de = dict(lic, locale="de-DE")
    for W, H in ((300, 200), (400, 250), (470, 380), (600, 350), (900, 500)):
        for nm, d in (("etapas", dv(EL, [("Canal", "stages"), ("Región", "stages"), ("Familia", "stages")], "Valor")),
                      ("pares", dv(PL, [("Origen", "source"), ("Destino", "target")], "Valor"))):
            _, r = await scene(b, f"largo_{nm}_{W}x{H}", d, W, H, de, extra=lambda pg: pg.evaluate(OVER))
            check(f"largo {nm} {W}x{H}: textos sin pisarse y con nombres de nodo", not r["o"] and r["labs"] > 0, f"textos={r['n']} etiquetas={r['labs']} pisados={r['o'][:3]}")

    # Plantillas de formato (F13): copiar en A, pegar en B. Viaja el aspecto; lo del dato y los textos de B se quedan.
    C = lambda h: {"solid": {"color": h}}
    FA = {"style": {"template": "classic", "copyFormat": True, "guide": False}, "flows": {"opacity": 60, "colorBy": "target"},
          "labels": {"fontSize": 11, "color": C("#112233"), "units": "millions"}, "order": {"nodeOrder": "value"},
          "accessibility": {"focusWidth": 4}}
    FB = {"style": {"copyFormat": True, "guide": False}, "labels": {"bold": True, "units": "thousands"}, "order": {"nodeOrder": "name"}}
    async def copia(pg):
        await pg.evaluate("() => { document.execCommand = () => false; }")
        await pg.click(".tcviz-formato button:text('Copy this format')")
        return await pg.input_value(".tcviz-formato textarea")
    _, txt = await scene(b, "formato_copiar", d_stages(objects=FA), 900, 520, lic, view=1, extra=copia)
    j = json.loads(txt)["objects"] if txt else {}
    check("formato: copia el aspecto y deja fuera unidades, orden y accesibilidad",
          j.get("labels") == {"fontSize": 11, "color": "#112233"} and j.get("flows") == {"opacity": 60, "colorBy": "target"} and j.get("style") == {"template": "classic"}
          and "order" not in j and "accessibility" not in j, txt)
    async def pega(pg):
        await pg.fill(".tcviz-formato textarea", txt)
        en = await pg.is_enabled(".tcviz-formato button:text('Apply')")
        await pg.click(".tcviz-formato button:text('Apply')")
        return en, await pg.evaluate("() => __persist")
    _, (en, pers) = await scene(b, "formato_pegar", d_stages(objects=FB), 900, 520, lic, view=1, extra=pega)
    rep = {r["objectName"]: r["properties"] for r in (pers[-1].get("replace") or [])} if pers else {}
    rem = {r["objectName"]: r["properties"] for r in (pers[-1].get("remove") or [])} if pers else {}
    check("formato: una llamada; queda el aspecto de A y se conserva lo de B que no viaja",
          en and len(pers) == 1 and rep.get("labels") == {"units": "thousands", "fontSize": 11, "color": "#112233"} and rep.get("style") == {"guide": False, "template": "classic", "copyFormat": False}
          and "order" not in rep and not rem, json.dumps(pers, ensure_ascii=False))
    async def hay(pg): return await pg.locator(".tcviz-formato").count()
    _, nr = await scene(b, "formato_lectura", d_stages(objects=FA), 900, 520, lic, view=0, extra=hay)
    check("formato: el panel no sale en lectura", nr == 0, str(nr))

    # Etiquetas de flujo sin reborde, en blanco o negro según la cinta (prueba Desktop 08-12); negrita de nombres configurable.
    FL = "() => Array.from(document.querySelectorAll('.tcsk-flowlabel')).map(t => ({ f: t.getAttribute('fill'), s: t.getAttribute('stroke') }))"
    NW = "() => Array.from(document.querySelectorAll('.tcsk-label text')).slice(0, 1).map(t => t.getAttribute('font-weight'))[0]"
    _, fl = await scene(b, "etiquetas_boardroom", d_stages(objects={"style": {"template": "boardroom"}}), 1200, 700, lic, extra=lambda pg: pg.evaluate(FL))
    check("etiquetas de flujo: sin reborde y en blanco o negro", fl and all(x["s"] is None and x["f"] in ("#FFFFFF", "#252423") for x in fl), str(fl[:4]))
    _, w = await scene(b, "etiquetas_sin_negrita", d_stages(objects={"labels": {"nameBold": False}}), 1200, 700, lic, extra=lambda pg: pg.evaluate(NW))
    check("negrita de nombres: se puede quitar", w == "400", str(w))
    MID = """() => { const xs = Array.from(document.querySelectorAll('.tcsk-label')); const mid = xs.filter(g => g.getAttribute('data-label').startsWith('s1'));
        return mid.map(g => Array.from(g.querySelectorAll('text')).map(t => t.getAttribute('fill')).join('/')); }"""
    _, mid = await scene(b, "etiquetas_medio_oscuro", d_stages(objects={"style": {"template": "boardroom"}}), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(MID))
    check("etapa intermedia: nombre y cifras en blanco sobre fondo oscuro", mid and all(x == "#FFFFFF/#FFFFFF" for x in mid), str(mid))

    # Texto sobre cintas oscuras al pasar el ratón (prueba Desktop 08-12: Horeca se oscurecía y el texto seguía negro).
    async def retinte(pg):
        q = "() => { const t = Array.from(document.querySelectorAll('.tcsk-label')).find(g => g.textContent.startsWith('Horeca')); return t ? t.querySelector('text').getAttribute('fill') : null; }"
        a0 = await pg.evaluate(q)
        await pg.hover("g.tcsk-node[data-item^='n:s1'][aria-label^='Horeca']")
        a1 = await pg.evaluate(q)
        await pg.mouse.move(2, 2); await pg.wait_for_timeout(100)
        return a0, a1, await pg.evaluate(q)
    _, (r0, r1, r2) = await scene(b, "retinte_hover", dv(ETAPAS, [("Región", "stages"), ("Canal", "stages"), ("Familia", "stages")], "Valor", objects={"nodes": {"fill": C("#2B2B2B")}}), 1200, 700, lic, extra=retinte)
    check("texto sobre cinta: negro en reposo, blanco al oscurecerse con el ratón, negro al salir", r0 == "#252423" and r1 == "#FFFFFF" and r2 == "#252423", f"{r0} → {r1} → {r2}")

    # Contraste real en cada etiqueta sobre cintas, en reposo, con el ratón y con una selección parcial: el color de cada
    # texto debe ser el que más contraste da con lo que se ve debajo (se recalcula en el navegador como lo haría el ojo).
    WORST = "() => Array.from(document.querySelectorAll('text[data-ul]')).filter(t => (t.getAttribute('fill') || '')[0] === '#').length"
    async def estados(pg):
        n0 = await pg.evaluate(WORST)
        q = "() => { const t = Array.from(document.querySelectorAll('.tcsk-label')).find(g => g.textContent.startsWith('Horeca')); return t ? t.querySelector('text').getAttribute('fill') : null; }"
        f0 = await pg.evaluate(q)
        await pg.click("g.tcsk-flow[data-item*='Horeca'][data-item*='Cervezas']")
        await pg.mouse.move(2, 2); await pg.wait_for_timeout(150)
        f1 = await pg.evaluate(q)
        return n0, f0, f1
    _, (n0, f0, f1) = await scene(b, "retinte_seleccion", dv(ETAPAS, [("Región", "stages"), ("Canal", "stages"), ("Familia", "stages")], "Valor",
                                  objects={"nodes": {"fill": C("#2B2B2B")}, "flows": {"opacity": 70}}), 1200, 700, lic, extra=estados)
    check("selección parcial: Horeca en blanco sobre sus cintas al 70 %, en negro cuando se apagan al seleccionar otra cinta", n0 > 0 and f0 == "#FFFFFF" and f1 == "#252423", f"{n0} textos · Horeca {f0} → {f1}")

    # Fondo oscuro con Report theme: cifras y cabeceras también se leen (antes, gris del tema #605E5C sobre oscuro).
    DIMS = "() => [...new Set(Array.from(document.querySelectorAll('.tcsk-head, .tcsk-label text:last-of-type')).map(t => t.getAttribute('fill')))]"
    _, dims = await scene(b, "fondo_oscuro_report", d_stages(objects={"background": {"color": C("#1B2A41")}}), 1200, 700, lic, extra=lambda pg: pg.evaluate(DIMS))
    check("fondo oscuro: cifras y cabeceras sin el gris oscuro del tema", dims and "#605E5C" not in dims, str(dims))

    # Fondo: el color de Background manda sobre el estilo y Transparent lo quita (prueba Desktop 08-12).
    BG = "() => ({ bg: document.getElementById('host').firstElementChild.style.background, name: document.querySelector('.tcsk-label text').getAttribute('fill') })"
    _, b1 = await scene(b, "fondo_transparente", d_stages(objects={"style": {"template": "boardroom"}, "background": {"transparent": True}}), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(BG))
    _, b2 = await scene(b, "fondo_color_sobre_estilo", d_stages(objects={"style": {"template": "boardroom"}, "background": {"color": C("#FFFFFF")}}), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(BG))
    check("fondo: Transparent quita el del estilo y el texto pasa a oscuro", b1["bg"] in ("transparent", "") and b1["name"] != "#FFFFFF", str(b1))
    check("fondo: el color de Background manda sobre el estilo", "255, 255, 255" in b2["bg"] and b2["name"] != "#FFFFFF", str(b2))

    # Small multiples (Pro): un panel por canal con Región → Familia; mismos colores; escala común.
    def d_sm(**kw): return dv(ETAPAS, [("Región", "stages"), ("Familia", "stages"), ("Canal", "panel")], "Valor", **kw)
    SM = """() => { const ps = Array.from(document.querySelectorAll('.tcsk-panel')); return { n: ps.length,
        t: ps.map(p => p.querySelector('.tcsk-ptitle').firstChild.textContent),
        h: ps.map(p => Array.from(p.querySelectorAll('g.tcsk-node[data-ci="0"] rect.tcsk-hit')).reduce((a, r) => a + parseFloat(r.getAttribute('height')), 0)),
        c: ps.map(p => { const o = {}; p.querySelectorAll('g.tcsk-node').forEach(g => { const l = g.getAttribute('aria-label').split(',')[0]; o[l] = g.querySelector('rect').getAttribute('fill'); }); return o; }) }; }"""
    tot = ETAPAS[ETAPAS["Valor"] > 0].groupby("Canal", sort=False)["Valor"].sum()
    if MODE == "pro":
        _, r = await scene(b, "sm_etapas", d_sm(), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(SM))
        same = all(r["c"][i].get(k) == r["c"][0].get(k) for i in range(1, r["n"]) for k in r["c"][0] if k in r["c"][i])
        ratio = [r["h"][i] / max(1e-9, float(tot[r["t"][i]])) for i in range(r["n"])] if r["n"] else []
        check("small multiples: un panel por canal, mismos colores por nombre", r["n"] == len(tot) and set(r["t"]) == set(tot.index) and same, f"{r['t']}")
        check("small multiples: escala común (alto ∝ total del panel)", ratio and max(ratio) / min(ratio) < 1.02, str([round(x, 4) for x in ratio]))
        _, r2 = await scene(b, "sm_independiente", d_sm(objects={"smallMultiples": {"scale": "independent"}}), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(SM))
        FZ = "() => Math.max(...Array.from(document.querySelectorAll('.tcsk-label text')).map(t => parseFloat(t.getAttribute('font-size'))))"
        _, f1 = await scene(b, "sm_letra_entero", d_stages(), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(FZ))
        _, f6 = await scene(b, "sm_letra_paneles", dv(ETAPAS, [("Región", "stages"), ("Canal", "stages"), ("Familia", "panel")], "Valor"), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(FZ))
        check("small multiples: la letra encoge con el panel", f6 < f1, f"entero={f1} paneles={f6}")
        check("small multiples: escala independiente rellena cada panel", r2["n"] == r["n"] and max(r2["h"]) / min(r2["h"]) < 1.1, str([round(x) for x in r2["h"]]))
        TARJ = "() => ({ bg: document.getElementById('host').firstElementChild.style.background, card: document.querySelector('.tcsk-panel rect').getAttribute('fill'), name: document.querySelector('.tcsk-label text').getAttribute('fill') })"
        _, tj = await scene(b, "sm_estilo_tarjetas", d_sm(objects={"style": {"template": "boardroom"}}), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(TARJ))
        check("small multiples: el fondo del estilo va en cada tarjeta, no en el visual", tj["bg"] in ("transparent", "") and tj["card"].lower() not in ("none", "#ffffff") and tj["name"] != "#252423", str(tj))
        await scene(b, "sm_pequeno", d_sm(objects={"smallMultiples": {"border": True, "columns": 3}}), 600, 350, lic, view=1)
        # Hover dentro de un panel: el rastreo se dibuja en ese panel.
        async def hov(pg):
            await pg.hover(".tcsk-panel[data-panel='1'] g.tcsk-node")
            return await pg.evaluate("() => ({ p1: document.querySelectorAll(\".tcsk-panel[data-panel='1'] .tcsk-trace\").length, p0: document.querySelectorAll(\".tcsk-panel[data-panel='0'] .tcsk-trace\").length })")
        _, hv = await scene(b, "sm_hover", d_sm(), 1200, 700, lic, view=1, extra=hov)
        check("small multiples: el rastreo va al panel del nodo", hv["p1"] > 0 and hv["p0"] == 0, str(hv))
    else:
        nt, r = await scene(b, "sm_free_lectura", d_sm(), 1200, 700, lic, view=0, extra=lambda pg: pg.evaluate(SM))
        check("free lectura: sin paneles, Sankey entero y nota", r["n"] == 0 and "small multiples" in nt, nt)

    # Comparison (Pro): marca de la comparación al final de cada cinta y cambio en las etiquetas; lo que solo está en la
    # comparación no se dibuja y se cuenta en la línea de estado.
    CMP = """() => ({ ghosts: document.querySelectorAll('.tcsk-ghost').length,
        h: Array.from(document.querySelectorAll('.tcsk-ghost')).map(m => parseFloat(m.getAttribute('height'))),
        links: document.querySelectorAll('.tcsk-flow').length, flow: Array.from(document.querySelectorAll('.tcsk-flowlabel')).map(t => t.textContent),
        nodes: Array.from(document.querySelectorAll('.tcsk-label text')).map(t => t.textContent) })"""
    if MODE == "pro":
        _, c1 = await scene(b, "cmp_etapas", with_cmp(d_stages(), lambda v: v / 1.1), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(CMP))
        check("comparison: una marca por cinta", c1["ghosts"] == c1["links"], f"{c1['ghosts']}/{c1['links']}")
        check("comparison: «+10%» en etiquetas de flujo y de nodo", c1["flow"] and all(re.search(r"\+10\s?%", t) for t in c1["flow"]) and any(re.search(r"\+10\s?%", t) for t in c1["nodes"]), f"{c1['flow'][:2]} {c1['nodes'][:4]}")
        _, c2 = await scene(b, "cmp_bajada", with_cmp(d_stages(objects={"comparison": {"labels": "abs"}}), lambda v: v * 1.25), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(CMP))
        rr = [b2 / b1 for b1, b2 in zip(c1["h"], c2["h"]) if b1 > 2]
        check("comparison: la marca está en la escala del valor (1,25 / (1/1,1) = 1,375) y el cambio en valor lleva «−»", rr and max(abs(x - 1.375) for x in rr) < 0.02 and all("−" in t for t in c2["flow"]), f"{[round(x, 3) for x in rr[:4]]} {c2['flow'][:2]}")
        _, c3 = await scene(b, "cmp_sin_contorno", with_cmp(d_stages(objects={"comparison": {"ghost": False, "labels": "off"}}), lambda v: v / 1.1), 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(CMP))
        check("comparison: Mark off y Labels off", c3["ghosts"] == 0 and not any("%" in t and "+" in t for t in c3["flow"]), str(c3["flow"][:2]))
        n4, _ = await scene(b, "cmp_pares_solo_comparacion", with_cmp(d_pairs(), lambda v: 100 if v == 0 else v * 0.8), 1200, 700, lic, view=1)
        check("comparison: lo que solo está en la comparación se cuenta y no se dibuja", "Only in the comparison, not drawn: 1" in n4, n4)
        async def tip(pg):
            await pg.hover(".tcsk-flow")
            return await pg.evaluate("() => JSON.stringify((window.__tips || []).slice(-1))")
        _, tp = await scene(b, "cmp_tooltip", with_cmp(d_stages(), lambda v: v / 1.1), 1200, 700, lic, view=1, extra=tip)
        print("    tooltip comparación:", (tp or "")[:300])
        # «What explains the change»: flujos que más mueven el total; lo mostrado + «Other flows» = el cambio total.
        EXP = """() => { const el = document.querySelector('.tcsk-explain'); const rows = Array.from(document.querySelectorAll('.tcsk-ex-row'));
            return { disp: el ? getComputedStyle(el).display : 'none', w: el ? el.getBoundingClientRect().width : 0,
              svgW: parseFloat(document.querySelector('svg').getAttribute('width')),
              names: rows.map(r => r.querySelector('.tcsk-ex-name').textContent), d: rows.map(r => parseFloat(r.getAttribute('data-d'))),
              total: (document.querySelector('.tcsk-ex-total') || {}).textContent || '' }; }"""
        def explain_data(d):
            vals = d["categorical"]["values"][0]["values"]
            cs = [float(v) * (0.7 + 0.1 * (i % 7)) for i, v in enumerate(vals)]
            d = with_cmp(d, lambda v: v); d["categorical"]["values"][-1]["values"] = cs
            return d, vals, cs
        de, vs, cs = explain_data(d_stages())
        _, ex = await scene(b, "explain_etapas", de, 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(EXP))
        dt = sum(vs) - sum(cs)
        ds = sorted([v - c for v, c in zip(vs, cs) if abs(v - c) > 1e-9], key=lambda x: -abs(x))
        check("explain: panel a la derecha, el diagrama le deja sitio", ex["disp"] == "flex" and ex["w"] >= 200 and ex["svgW"] <= 1200 - ex["w"] + 1, f"{ex['disp']} w={ex['w']} svg={ex['svgW']}")
        check("explain: 5 flujos + Other, del mayor cambio al menor", len(ex["d"]) == 6 and abs(ex["d"][0] - ds[0]) < 1e-6 and "Other flows" in ex["names"][-1] and all(abs(ex["d"][k]) >= abs(ex["d"][k + 1]) for k in range(4)), f"{ex['names']} {ex['d'][:2]} esperado {ds[:2]}")
        check("explain: el puente cuadra (Σ = cambio total)", abs(sum(ex["d"]) - dt) < 1e-6 * max(1, abs(dt)), f"{sum(ex['d'])} vs {dt}")
        check("explain: recorridos completos en etapas", all(n.count("→") == 2 for n in ex["names"][:5]), str(ex["names"][:2]))
        dp, _, _ = explain_data(d_pairs())
        async def exhov(pg):
            await pg.hover(".tcsk-ex-hot")
            return await pg.evaluate("() => document.querySelectorAll('.tcsk-trace').length")
        _, nh = await scene(b, "explain_pares_hover", dp, 1200, 700, lic, view=1, extra=exhov)
        check("explain: pasar por un flujo de pares resalta su cinta", nh > 0, str(nh))
        _, ep = await scene(b, "explain_pares", explain_data(d_pairs())[0], 1200, 700, lic, view=1,
                            extra=lambda pg: pg.evaluate("() => document.querySelector('.tcsk-ex-sub').textContent"))
        check("explain: en pares el total se rotula «All flows»", ep.startswith("All flows:"), ep)
        async def copia(pg):
            await pg.click(".tcsk-ex-copy")
            return await pg.evaluate("() => ({ btn: document.querySelector('.tcsk-ex-copy').textContent, txt: document.querySelector('.tcsk-ex-box').value, sel: document.querySelectorAll('.tcsk-flow.sel, .tcsk-flow[aria-selected=true]').length, n: document.querySelectorAll('.tcsk-ex-row').length })")
        _, cp = await scene(b, "explain_copiar", explain_data(d_stages())[0], 1200, 700, lic, view=1, extra=copia)
        lines = cp["txt"].split("\n")
        check("copy summary: título, total y una línea por flujo", lines[0].startswith("What explains the change — Valor vs Presupuesto") and "Change:" in lines[1] and len(lines) == cp["n"] + 2 and all(l.startswith("• ") for l in lines[2:]), cp["txt"][:200])
        check("copy summary: el botón responde (Copied o Ctrl+C)", cp["btn"] in ("Copied", "Press Ctrl+C"), cp["btn"])
        # RTL (árabe): el HTML de derecha a izquierda, el diagrama igual que en inglés y las flechas de los flujos «←».
        RTLJS = """() => ({ dir: document.querySelector('.tcsk').dir, svgDir: getComputedStyle(document.querySelector('.tcsk > svg')).direction,
            names: Array.from(document.querySelectorAll('.tcsk-ex-name')).map(n => n.textContent),
            x: Array.from(document.querySelectorAll('.tcsk-label text')).slice(0, 6).map(t => Math.round(t.getBoundingClientRect().left)),
            anchors: Array.from(document.querySelectorAll('.tcsk-label text')).slice(0, 6).map(t => t.getAttribute('text-anchor')),
            over: (() => { const a = document.querySelector('.tcsk > svg').getBoundingClientRect(), b = document.querySelector('.tcsk-explain').getBoundingClientRect(); return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)); })() })"""
        _, ren = await scene(b, "rtl_en", explain_data(d_stages())[0], 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(RTLJS))
        _, rar = await scene(b, "rtl_ar", explain_data(d_stages())[0], 1200, 700, dict(lic, locale="ar-SA"), view=1, extra=lambda pg: pg.evaluate(RTLJS))
        check("rtl: árabe con dir=rtl y el diagrama de izquierda a derecha", ren["dir"] == "ltr" and rar["dir"] == "rtl" and rar["svgDir"] == "ltr", f"{ren['dir']} {rar['dir']} {rar['svgDir']}")
        check("rtl: el panel no pisa el diagrama (a la izquierda en árabe)", ren["over"] < 1 and rar["over"] < 1, f"en={ren['over']} ar={rar['over']}")
        check("rtl: las etiquetas del diagrama no cambian de lado", rar["anchors"] == ren["anchors"], f"{ren['anchors']} / {rar['anchors']}")
        check("rtl: flujos con «←» y sin «→»", rar["names"] and all("←" in n and "→" not in n for n in rar["names"][:5]), str(rar["names"][:2]))
        dpo, _, _ = explain_data(d_pairs(objects={"comparison": {"explain": False}}))
        _, eo = await scene(b, "explain_off", dpo, 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(EXP))
        check("explain: apagado no ocupa sitio", eo["disp"] == "none" and eo["svgW"] == 1200, str(eo["disp"]) + " " + str(eo["svgW"]))
        de2, _, _ = explain_data(d_stages())
        _, es = await scene(b, "explain_pequeno", de2, 500, 300, lic, view=1, extra=lambda pg: pg.evaluate(EXP))
        check("explain: en pequeño no sale", es["disp"] == "none", es["disp"])
        de3, _, _ = explain_data(d_stages(objects={"comparison": {"explainCount": 3}, "style": {"template": "boardroom"}}))
        _, e3 = await scene(b, "explain_3_boardroom", de3, 1200, 700, lic, view=1, extra=lambda pg: pg.evaluate(EXP))
        check("explain: Flows in the explanation = 3", len(e3["d"]) == 4, str(e3["names"]))
    else:
        nt, c6 = await scene(b, "cmp_free_lectura", with_cmp(d_stages(), lambda v: v / 1.1), 1200, 700, lic, view=0, extra=lambda pg: pg.evaluate(CMP))
        check("free lectura: sin marca ni cambio, y nota", c6["ghosts"] == 0 and not any("+10" in t for t in c6["flow"]) and "comparison" in nt, nt)
        _, ef = await scene(b, "explain_free_lectura", with_cmp(d_stages(), lambda v: v / 1.1), 1200, 700, lic, view=0,
                            extra=lambda pg: pg.evaluate("() => getComputedStyle(document.querySelector('.tcsk-explain')).display"))
        check("free lectura: sin «What explains the change»", ef == "none", ef)

    # Free sin licencia: estilo Pro editando = vista previa con marca; en lectura, resultado gratis sin marca.
    if MODE == "free":
        async def wm(pg): return await pg.evaluate("() => getComputedStyle(document.querySelector('.tcviz-wm')).display")
        _, edit = await scene(b, "free_estilo_edicion", d_stages(objects={"style": {"template": "boardroom"}}), 900, 520, lic, view=1, extra=wm)
        _, read = await scene(b, "free_estilo_lectura", d_stages(objects={"style": {"template": "boardroom"}}), 900, 520, lic, view=0, extra=wm)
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
