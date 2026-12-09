# -*- coding: utf-8 -*-
"""Genera capabilities.json y tools/caps_en.json a partir de una sola definición.

Ejecutar desde la raíz del repo:
    python tools/gen_capabilities.py && python tools/extract_ui.py && python tools/i18n_build.py

Sankey Diagram by TCViz. Roles DEFINITIVOS de la 1.0 (SPEC §1, sankey-SPEC.md): un rol publicado no se cambia sin romper
informes, así que están todos aunque el código del hito 0 aún no use migración, Node group, Comparison ni Small multiples.

Modo por roles, sin interruptor (una condición por modo):
  Source + Target            -> pares
  Stages (2-10)              -> etapas
  Concept (+ Concept group)  -> balance
  Entity + Period + State    -> migración (roles publicados; el modo llega más tarde)
Varios campos en un pozo con "for": {"in": ...}, nunca "bind" (lección del Gantt, 02-12-2026).

Los nombres internos de objetos y propiedades NO se renombran nunca después de publicar (rompería los informes guardados):
solo el nombre visible, el orden y opciones nuevas.
"""
import io, json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (nombre interno, nombre visible, tipo, descripción)
ROLES = [
    ("values", "Value", "Measure", "The size of each flow. For a P&L, one measure per line in statement order (revenue, costs, subtotals), or one signed amount with Concept."),
    ("source", "Source", "Grouping", "Where each flow starts. Use with Target (pairs mode). To use Stages or Concept instead, remove Source and Target first."),
    ("target", "Target", "Grouping", "Where each flow ends. Use with Source (pairs mode). To use Stages or Concept instead, remove Source and Target first."),
    ("stages", "Stages", "Grouping", "Two to ten fields, one column per field: channel, region, product (stages mode). Locked while Source, Target or Concept has a field: remove it first."),
    ("concept", "Concept", "Grouping", "P&L line of each row, with one signed amount in Value: income positive, costs negative. Or leave it empty and put one measure per P&L line in Value. Locked while Source, Target or Stages has a field: remove it first."),
    ("conceptGroup", "Concept group (Pro)", "Grouping", "Statement section of each concept, in order (use Sort by column): revenue, cost of sales, operating expenses, taxes. Each section is a subtotal step."),
    ("entity", "Entity", "Grouping", "The customer, product or account that moves between states (migration mode)."),
    ("period", "Period", "Grouping", "The date or period of each state (migration mode)."),
    ("state", "State", "Grouping", "The state of the entity in each period: segment, tier, status (migration mode)."),
    ("nodeGroup", "Node group (Pro)", "Grouping", "A field that groups nodes into clusters."),
    ("panel", "Small multiples (Pro)", "Grouping", "One diagram per value, on a shared scale."),
    ("comparison", "Comparison (Pro)", "Measure", "Budget or prior period, to compare every flow."),
    ("tooltips", "Tooltips", "Measure", "Extra values in the tooltip, up to 10."),
]

def E(*items):
    return [{"value": v, "displayName": n, "displayNameKey": k} for v, k, n in items]

# Report theme y Classic son gratis; los seis de la colección son Pro (vista previa con marca de agua al editar).
TEMPLATES = E(("report", "Enum_tpl_report", "Report theme"), ("classic", "Enum_tpl_classic", "Classic"),
              *[(k, "Enum_tpl_" + k, k.capitalize() + " (Pro)") for k in ("boardroom", "ledger", "editorial", "signal", "aurora", "terrace")])

UNITS = E(("auto", "Enum_un_auto", "Auto"), ("none", "Enum_un_none", "None"), ("thousands", "Enum_un_thousands", "Thousands"),
          ("millions", "Enum_un_millions", "Millions"), ("billions", "Enum_un_billions", "Billions"))

# (objeto, nombre, [(prop, nombre, tipo)])  tipo: bool | num | text | color | colorfx | font | size | fmt | enum:[...]
# Orden de las tarjetas = estándar de la cartera: Style template, lo propio (de más a menos usado), Accessibility, Background.
OBJECTS = [
    ("general", "General", [
        # Formato dinámico de la medida: llega por fila en values[c].objects[i].general.formatString
        ("formatString", "Format string", "fmt"),
    ]),
    ("style", "Style template", [
        ("template", "Template", TEMPLATES),
        ("guide", "Setup guide", "bool"),
        # Copiar y pegar el formato (src/comun/plantilla.ts): abre un panel dentro del visual mientras se edita.
        ("copyFormat", "Copy or paste format", "bool"),
    ]),
    ("order", "Sorting", [
        ("nodeOrder", "Node order", E(("model", "Enum_no_model", "Data model"), ("name", "Enum_no_name", "Name"),
                                      ("value", "Enum_no_value", "Value"),
                                      ("crossings", "Enum_no_crossings", "Minimize crossings (reorders when you filter)"),
                                      ("custom", "Enum_no_custom", "Custom (drag nodes up or down)"))),
        # Guarda el orden actual: al filtrar, los nodos no cambian de sitio (nuevos al final; los que faltan cierran el hueco).
        ("lockLayout", "Lock layout", "bool"),
        # Oculto (no sale en el panel): JSON con las claves de nodo en orden. Lo escriben Lock layout y el arrastre.
        ("saved", "Saved order", "text"),
        ("blankStage", "Skip stages: empty stage value", E(("blank", "Enum_bs_blank", "Show as (Blank)"), ("skip", "Enum_bs_skip", "Skip the stage"),
                                                          ("end", "Enum_bs_end", "End the path"))),
    ]),
    ("clustering", "Node clustering", [
        ("mode", "Group nodes", E(("off", "Enum_gm_off", "Off"), ("small", "Enum_gm_small", "Small nodes"),
                                  ("field", "Enum_gm_field", "By field (Pro)"))),
        ("threshold", "Small: below % of the stage", "num"),
        ("topN", "Keep the top N per stage (0 = all)", "num"),
        ("label", "Group label (empty = automatic)", "text"),
        # Guarda qué grupos están desplegados y qué ramas plegadas (al soltar el clic, nunca en update()).
        ("remember", "Remember expanded and collapsed", "bool"),
        # Oculto: JSON {e: ids desplegados, c: claves plegadas}.
        ("state", "Saved state", "text"),
    ]),
    ("nodes", "Nodes", [
        # fx: regla por fila (ConstantOrRule + selector comodín + altConstantValueSelector null). El color fijo pinta todos.
        ("fill", "Color (fx)", "colorfx"),
        # Color de un nodo concreto (selector del nodo): manda sobre la regla y el color por nombre.
        ("nodeColor", "Node color", "color"),
        ("width", "Width (0 = automatic)", "num"),
        ("gap", "Space between nodes (0 = automatic)", "num"),
        ("shape", "Shape", E(("bar", "Enum_sh_bar", "Bar"), ("rounded", "Enum_sh_rounded", "Rounded"), ("capsule", "Enum_sh_capsule", "Capsule"))),
    ]),
    ("flows", "Flows", [
        ("colorBy", "Color flows by", E(("auto", "Enum_cb_auto", "Auto (balance: by sign, else source)"), ("source", "Enum_cb_source", "Source"),
                                        ("target", "Enum_cb_target", "Target"), ("neutral", "Enum_cb_neutral", "Neutral"),
                                        ("first", "Enum_cb_first", "First stage (follow each origin)"),
                                        ("last", "Enum_cb_last", "Last stage (where each path ends)"))),
        # Grosor mínimo de dibujo; la cinta engordada lleva trazo discontinuo y la línea de estado lo cuenta (SPEC §2).
        ("minWidth", "Minimum ribbon width (px, 0 = off)", "num"),
        ("fill", "Color (fx)", "colorfx"),
        ("opacity", "Opacity %", "num"),
        ("curvature", "Curvature %", "num"),
        ("arrows", "Directional arrows", E(("auto", "Enum_ar_auto", "Auto (returns and loops)"), ("always", "Enum_ar_always", "Always"),
                                           ("off", "Enum_ar_off", "Off"))),
    ]),
    # Comparison (Pro, SPEC §7): marca de la comparación al final de cada cinta y cambio en las etiquetas.
    ("comparison", "Comparison (Pro)", [
        ("ghost", "Comparison mark on ribbons", "bool"),
        ("labels", "Change in labels", E(("pct", "Enum_cl_pct", "Percent"), ("abs", "Enum_cl_abs", "Value"), ("off", "Enum_cl_off", "Off"))),
        ("color", "Mark color (empty = automatic)", "color"),
    ]),
    ("labels", "Labels", [
        ("show", "Node labels", "bool"),
        ("content", "Node label content", E(("all", "Enum_lc_all", "Name, value and % of stage"), ("value", "Enum_lc_value", "Name and value"),
                                            ("name", "Enum_lc_name", "Name"))),
        ("flowLabels", "Flow labels", "bool"),
        ("flowContent", "Flow label content", E(("value", "Enum_fc_value", "Value"), ("both", "Enum_fc_both", "Value and % of source"))),
        ("headers", "Stage headers", "bool"),
        ("fontFamily", "Font", "font"),
        ("fontSize", "Text size", "size"),
        # Negrita del control de fuente: cifras de los nodos y etiquetas de flujo. Nombres y cabeceras, con su interruptor.
        ("bold", "Bold values", "bool"),
        ("nameBold", "Bold node names", "bool"),
        ("headerBold", "Bold stage headers", "bool"),
        ("color", "Text color (empty = automatic)", "color"),
        ("units", "Display units", UNITS),
    ]),
    ("lines", "P&L lines", [
        ("type", "Line type", E(("income", "Enum_lt_income", "Income (adds)"), ("cost", "Enum_lt_cost", "Cost (subtracts)"), ("subtotal", "Enum_lt_subtotal", "Subtotal (closes a step)"))),
        ("subtotalAfter", "Subtotal after this line (Pro)", "bool"),
        ("subtotalName", "Subtotal name", "text"),
    ]),
    ("balance", "P&L", [
        ("costsAs", "Costs stored as", E(("negative", "Enum_ca_negative", "Negative"), ("positive", "Enum_ca_positive", "Positive (expense accounts)"))),
        ("totalLabel", "Total label (empty = automatic)", "text"),
        ("resultLabel", "Result label (empty = automatic)", "text"),
        ("lossLabel", "Loss label (empty = automatic)", "text"),
        ("subtotalLabels", "Subtotal names, comma-separated (empty = automatic)", "text"),
        ("incomeColor", "Income color", "color"),
        ("costColor", "Cost color", "color"),
        ("profitColor", "Profit color", "color"),
        ("lossColor", "Loss color", "color"),
    ]),
    ("status", "Status line", [
        ("show", "Show", "bool"),
        ("equation", "Balance equation", "bool"),
    ]),
    ("smallMultiples", "Small multiples", [
        ("columns", "Columns (0 = automatic)", "num"),
        ("gap", "Space between panels", "num"),
        ("scale", "Scale", E(("shared", "Enum_sc_shared", "Shared (same width = same value)"), ("independent", "Enum_sc_independent", "Each panel its own"))),
        ("titleFontFamily", "Title font", "font"),
        ("titleSize", "Title size", "size"),
        ("titleColor", "Title color (empty = automatic)", "color"),
        ("titleBold", "Bold title", "bool"),
        ("titleAlign", "Title alignment", E(("left", "Enum_al_left", "Left"), ("center", "Enum_al_center", "Center"))),
        ("background", "Panel background", "color"),
        ("border", "Panel border", "bool"),
        ("borderColor", "Panel border color", "color"),
    ]),
    ("accessibility", "Accessibility", [
        ("highContrast", "High contrast", E(("auto", "Enum_hc_auto", "Automatic (Windows setting)"), ("on", "Enum_hc_on", "On"))),
        ("focusColor", "Keyboard focus color", "color"),
        ("focusWidth", "Keyboard focus width", "num"),
        ("minTextSize", "Minimum text size", "size"),
    ]),
    ("background", "Background", [
        # Manda sobre el fondo del estilo; Transparent lo quita y se ve el del informe.
        ("color", "Color (empty = style)", "color"),
        ("transparent", "Transparent (no background)", "bool"),
    ]),
]

def ptype(t):
    if t == "bool": return {"bool": True}
    if t == "num": return {"numeric": True}
    if t == "text": return {"text": True}
    if t in ("color", "colorfx"): return {"fill": {"solid": {"color": True}}}
    if t == "fmt": return {"formatting": {"formatString": True}}
    if t == "font": return {"formatting": {"fontFamily": True}}
    if t == "size": return {"formatting": {"fontSize": True}}
    return {"enumeration": t}

GROUPING = ["source", "target", "stages", "concept", "conceptGroup", "entity", "period", "state", "nodeGroup", "panel"]
MULTI = {"stages", "tooltips", "values", "comparison"}

def cond(**allowed):
    """Condición de un modo: los roles de agrupación no nombrados quedan a 0; medidas y extras comunes a todos."""
    c = {r: {"max": 0} for r in GROUPING}
    c.update({"nodeGroup": {"max": 1}, "panel": {"max": 1}, "values": {"max": 1}, "comparison": {"max": 1}, "tooltips": {"max": 10}})
    for r, m in allowed.items():
        c[r] = {"max": m}
    return c

def sel(role):
    return {"for": {"in": role}} if role in MULTI else {"bind": {"to": role}}

def main():
    en = {}
    roles = []
    for name, disp, kind, desc in ROLES:
        k = f"Role_{name}"
        en[k] = disp; en[k + "_Desc"] = desc
        roles.append({"name": name, "kind": kind, "displayName": disp, "displayNameKey": k,
                      "description": desc, "descriptionKey": k + "_Desc"})
    objects = {}
    for obj, disp, props in OBJECTS:
        en[f"Obj_{obj}"] = disp
        p = {}
        for prop, pd, t in props:
            key = f"Prop_{obj}_{prop}"
            en[key] = pd
            p[prop] = {"displayName": pd, "displayNameKey": key, "type": ptype(t)}
            if isinstance(t, list):
                for it in t: en[it["displayNameKey"]] = it["displayName"]
        objects[obj] = {"displayName": disp, "displayNameKey": f"Obj_{obj}", "properties": p}
    caps = {
        "dataRoles": roles,
        "dataViewMappings": [{
            # Sin "min": un pozo a medio llenar llega igual y el visual explica qué falta (pista en el estado vacío).
            "conditions": [
                cond(source=1, target=1),                 # pares
                cond(stages=10),                          # etapas
                cond(concept=1, conceptGroup=1),          # balance (formato largo)
                cond(values=30, comparison=30),           # P&L ancho: una medida por línea
                cond(entity=1, period=1, state=1),        # migración
            ],
            "categorical": {
                "categories": {
                    # una fila por combinación de todas las columnas de nodo: cada cinta lleva sus propias identidades
                    "select": [sel(r) for r in GROUPING],
                    "dataReductionAlgorithm": {"window": {"count": 30000}},
                },
                "values": {
                    "select": [sel("values"), sel("comparison"), sel("tooltips")],
                },
            },
        }],
        "objects": objects,
        "tooltips": {"supportedTypes": {"default": True, "canvas": True}, "roles": ["tooltips"]},
        # Drill dentro de una etapa (Región -> País), gestionado por el host. Apagado por defecto (patrón Gantt): así llegan
        # todos los campos de Stages a la vez. El interruptor con host.setCanDrill llega en un hito posterior.
        "drilldown": {"roles": ["stages"], "canDisableDrill": {"disabledByDefault": True}},
        "sorting": {"default": {}},
        "supportsHighlight": True,
        "supportsLandingPage": True,
        "supportsEmptyDataView": True,
        "supportsKeyboardFocus": True,
        "supportsMultiVisualSelection": True,
        "privileges": [],
        "supportsOnObjectFormatting": True,
        "enablePointerEventsFormatMode": True,
    }
    io.open(os.path.join(ROOT, "capabilities.json"), "w", encoding="utf-8", newline="\n").write(
        json.dumps(caps, indent=2, ensure_ascii=False) + "\n")
    io.open(os.path.join(ROOT, "tools", "caps_en.json"), "w", encoding="utf-8", newline="\n").write(
        json.dumps(en, indent=2, ensure_ascii=False) + "\n")
    print("capabilities.json:", len(roles), "roles,", len(objects), "objects,", len(en), "keys")

if __name__ == "__main__":
    main()
