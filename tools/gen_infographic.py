# -*- coding: utf-8 -*-
"""Infografías y capturas de la ficha del Sankey (1366x768, assets/) con la plantilla común de la web.

Plantilla: C:/tcviz/datos/demo_rtm/infografias.py (la de Gantt, Treemap y Pareto). El contenido sale de
docs/WEBSITE-PRODUCT-PAGE.md (la entrada de data.jsx): se corrige la ficha, no la imagen. Las imágenes son del simulador
(tools/simulador/ficha_sankey.py), que carga el visual real con los datos públicos de Begudes Nord (Sankey_Dataset.xlsx);
ninguna lleva la marca "Pro preview" (la build de prueba fuerza Pro). render() espera a que Edge escriba la imagen
(04-12-2026: volvía antes y se reutilizaba la anterior).

    node build-test.js && python tools/simulador/ficha_sankey.py && python tools/gen_infographic.py
Salida: assets/infographic.png, infographic-pro.png, Screenshot_1..5.png (HTML intermedios en .tmp/ficha).
"""
import html, json, os, re, shutil, subprocess, sys, tempfile, time
sys.path.insert(0, r"C:\tcviz\datos\demo_rtm")
import infografias as I
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAP = os.path.join(ROOT, "tools", "simulador", "capturas")
ASSETS = os.path.join(ROOT, "assets")
OUT = os.path.join(ROOT, ".tmp", "ficha")
os.makedirs(OUT, exist_ok=True)
md = open(os.path.join(ROOT, "docs", "WEBSITE-PRODUCT-PAGE.md"), encoding="utf-8").read()
js = re.search(r"```js\n(.*?)\n```", md, re.S).group(1).strip().rstrip(",")
r = subprocess.run(["node", "-e", "process.stdout.write(JSON.stringify(eval('(' + require('fs').readFileSync(0,'utf8') + ')')))"],
                   input=js, capture_output=True, text=True, encoding="utf-8", check=True)
P = json.loads(r.stdout)
e = html.escape
CSS = I.CSS % {"pop": I.uri(os.path.join(I.BASE, "tema", "Poppins"))}
LOGO = I.uri(os.path.join(I.WEB, "logos", "tcviz-logo-light.svg"))
cap = lambda n: I.uri(os.path.join(CAP, n + ".png")).replace(" ", "%20")
DATOS = "Sample data: Begudes Nord, a fictitious drinks company"


def render(h_html, png2x, png1x):
    if os.path.exists(png2x):
        os.remove(png2x)
    subprocess.run([I.EDGE, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
                    "--allow-file-access-from-files", f"--screenshot={png2x}", "--window-size=1366,768", I.uri(h_html).replace(" ", "%20")],
                   capture_output=True, timeout=90)
    antes = -1
    for _ in range(120):
        ahora = os.path.getsize(png2x) if os.path.exists(png2x) else 0
        if ahora and ahora == antes:
            break
        antes = ahora
        time.sleep(0.5)
    Image.open(png2x).convert("RGB").resize((1366, 768), Image.LANCZOS).save(png1x, optimize=True)
    print("  ", os.path.relpath(png1x, ROOT))


def cabecera(titulo, sub, tier='<span class="pill free">Free</span><span class="pill pro">Pro</span>'):
    return (f'<div class="cab"><img class="logo" src="{LOGO}"><div class="sep"></div>'
            f'<div><h1>{e(titulo)}</h1><p>{e(sub)}</p></div><div class="tier">{tier}</div></div><div class="raya"></div>')


PIE = (f'<div class="fin"><span>tcviz.com · Power BI custom visual · {e(P["name"])}</span>'
       f'<span>{e(DATOS)} · drawn by the visual, Report theme</span></div>')
FREE = '<span class="pill free">Free</span>'
PRO = '<span class="pill pro">Pro</span>'


def pagina(nombre, cuerpo, extra_css=""):
    h = os.path.join(OUT, nombre + ".html")
    open(h, "w", encoding="utf-8").write(f'<!doctype html><html><head><meta charset="utf-8"><style>{CSS}{extra_css}</style></head><body>{cuerpo}</body></html>')
    return h


# 1. Plantilla común de la web, con el diagrama por etapas como imagen central
tmp = tempfile.mkdtemp()
try:
    shutil.copy(os.path.join(CAP, "ficha_central.png"), os.path.join(tmp, "central_99.png"))
    exp, I.EXP = I.EXP, tmp
    h1 = os.path.join(OUT, "sankey-infographic.html")
    ficha = I.ficha(P, 99, "Where do sales go, from channel to product?")
    assert "Power BI Desktop, TCViz theme" in ficha   # la imagen es del simulador, no de Desktop
    open(h1, "w", encoding="utf-8").write(ficha.replace("Power BI Desktop, TCViz theme", "drawn by the visual, Report theme"))
    I.EXP = exp
    render(h1, os.path.join(OUT, "sankey-infographic@2x.png"), os.path.join(ASSETS, "infographic.png"))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# 2. Free frente a Pro con los mismos datos
DOS = """.dos{position:absolute;left:24px;right:24px;top:115px;bottom:40px;display:grid;grid-template-columns:1fr 1fr;gap:16px}
.dos .card{padding:14px 16px;display:flex;flex-direction:column}
.dos img{width:100%;border-radius:4px;display:block;border:1px solid #EEE}
.dos h2{font-size:16px} .dos .f h2{color:#3E9C5B} .dos .p h2{color:#2B6CB0}
.dos ul{list-style:none;margin-top:10px;columns:2;column-gap:18px}
.dos li{font-size:12.5px;line-height:1.35;padding-left:16px;position:relative;margin-bottom:6px;break-inside:avoid}
.dos .f li:before{content:'✓';color:#3E9C5B;position:absolute;left:0;font-weight:700}
.dos .p li:before{content:'+';color:#2B6CB0;position:absolute;left:0;font-weight:700}
.sub{font-size:12.5px;color:#666;margin:-4px 0 8px}"""
free_items = ["Pairs with cycles, stages, migration", "Layout that stays put", "Labels readable at report size",
              "Zeros and negatives counted", "Group small nodes, fold branches", "fx, 44 languages"]
li = lambda xs: "".join(f"<li>{e(x)}</li>" for x in xs)
h2 = pagina("sankey-infographic-pro", cabecera("Free shows the flows. Pro shows what changed.", f'{P["name"]} — the same sales, without and with a licence.') + f"""
<div class="dos">
<div class="card f"><h2>Free — a complete Sankey</h2><div class="sub">Sales by channel, region and product family.</div>
<img src="{cap('ficha_free')}"><ul>{li(free_items)}</ul></div>
<div class="card p"><h2>Pro — against budget</h2><div class="sub">A mark on every flow, the change in each label and the flows that explain it.</div>
<img src="{cap('ficha_pro')}"><ul>{li(P["freemium"]["pro"][:6])}</ul></div>
</div>
<div class="fin"><span>tcviz.com · Power BI custom visual · {e(P["name"])}</span><span>Without a licence, Pro features are drawn working under a "Pro preview" watermark while you edit.</span></div>""", DOS)
render(h2, os.path.join(OUT, "sankey-infographic-pro@2x.png"), os.path.join(ASSETS, "infographic-pro.png"))

# 3. Capturas de la ficha: una idea por imagen
UNA = """.una{position:absolute;left:24px;right:24px;top:112px;bottom:40px;display:flex;gap:16px}
.una .card{padding:14px;display:flex;align-items:center;justify-content:center;flex:1;min-width:0}
.una img{max-width:100%;max-height:100%;display:block}
.una .lado{flex:0 0 300px;flex-direction:column;align-items:flex-start;justify-content:flex-start}
.una .lado h2{font-size:17px;margin-bottom:8px} .una .lado p{font-size:13.5px;line-height:1.45;color:#444;margin-bottom:10px}
.tres{position:absolute;left:24px;right:24px;top:112px;bottom:40px;display:grid;grid-template-columns:1.55fr 1fr;grid-template-rows:1fr 1fr;gap:14px}
.tres .card{padding:10px;display:flex;flex-direction:column;align-items:flex-start;min-height:0;overflow:hidden}
.tres .l{grid-row:1 / span 2}
.tres img{flex:1 1 auto;min-height:0;width:100%;object-fit:contain;object-position:left top;display:block}
.tres b{font-size:12.5px;margin-bottom:6px;color:#555}"""
EST3 = """.est3{position:absolute;left:24px;right:24px;top:112px;bottom:40px;display:grid;grid-template-columns:repeat(2,1fr);gap:14px}
.est3 .card{padding:10px;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.est3 img{flex:1 1 auto;min-height:0;width:100%;object-fit:contain;display:block;border-radius:3px} .est3 b{font-size:15px;margin-top:6px;color:#444}"""


def una(n, titulo, sub, img, lado_h, lado_p, tier):
    ps = "".join(f"<p>{e(x)}</p>" for x in lado_p)
    h = pagina(f"sankey-shot-{n}", cabecera(titulo, sub, tier) + f"""<div class="una"><div class="card"><img src="{cap(img)}"></div>
<div class="card lado"><h2>{e(lado_h)}</h2>{ps}</div></div>""" + PIE, UNA)
    render(h, os.path.join(OUT, f"sankey-shot-{n}@2x.png"), os.path.join(ASSETS, f"Screenshot_{n}.png"))


una(1, "What explains the change against budget?", "Comparison (Pro): a mark on every flow, the change in each label, and the flows that moved the total most.",
    "ficha_explain", "From budget to actual, flow by flow",
    ["The thin mark at the end of each ribbon has the width of the budget: taller than the ribbon means the flow went down.",
     "The panel goes from the budget total to the actual one through the five flows that moved it most, plus the rest, so it adds up.",
     "Copy summary puts it on the clipboard as text, ready for an email."], PRO)
una(2, "Who moved between segments this year?", "Migration mode (free): each customer's first segment against the last one, with New and Lost. Dot flow (Pro): one dot per customer.",
    "ficha_migration", "Customers, not just totals",
    ["Customer, Month and Segment are enough: no reshaping of the table. Both columns add up to the same customers.",
     "Customers who arrived during the year come from New; those who left go to Lost.",
     "With Dot flow, each dot is a customer: hover it for the name. Click a flow to filter the report by those customers."], FREE + PRO)
una(3, "Where does the volume go, returns included?", "Pairs mode (free): a table of flows from plants to warehouses to channels. A node can be both a source and a target.",
    "ficha_pairs", "Cycles drawn, nothing hidden",
    ["Returns that go back to the warehouse run under the diagram as a return; a transfer inside a warehouse is a loop.",
     "A flow that skips a stage, like a plant selling to its own stores, passes through it.",
     "The status line counts the zero and the negative row instead of dropping them in silence."], FREE)
# Las tres a la misma escala para que el texto del visual se lea en la ficha (rechazo 100.3.2.2 del Treemap, 25-11).
h4 = pagina("sankey-shot-4", cabecera("It adapts to the space you give it", "The same visual in a large, medium and small slot, at the same scale. In a small one the middle labels and headers go; nodes and flows never do.", FREE) + f"""
<div class="tres"><div class="card l"><b>Large · 560 × 330</b><img src="{cap('ficha_size_l')}" style="flex:none;width:756px;object-fit:fill"></div>
<div class="card"><b>Medium · 360 × 215</b><img src="{cap('ficha_size_m')}" style="flex:none;width:486px;object-fit:fill"></div>
<div class="card"><b>Small · 260 × 180</b><img src="{cap('ficha_size_s')}" style="flex:none;width:351px;object-fit:fill"></div></div>""" + PIE, UNA)
render(h4, os.path.join(OUT, "sankey-shot-4@2x.png"), os.path.join(ASSETS, "Screenshot_4.png"))
# Dos estilos grandes (uno claro, uno oscuro): con tres, cada uno cabe a escala 1 y el texto queda pequeño, los seis nombrados en el subtítulo (nunca seis miniaturas: rechazo 100.3.2.2).
est = "".join(f'<div class="card"><img src="{cap("ficha_style_" + s)}"><b>{s.title()}</b></div>'
              for s in ("ledger", "aurora"))
h5 = pagina("sankey-shot-5", cabecera("Six collection styles", "Boardroom, Ledger, Editorial, Signal, Aurora and Terrace: the same looks as the rest of TCViz. Report theme and Classic are free; the six styles are Pro.", PRO) +
            f'<div class="est3">{est}</div>' + PIE, UNA + EST3)
render(h5, os.path.join(OUT, "sankey-shot-5@2x.png"), os.path.join(ASSETS, "Screenshot_5.png"))
print("ok")
