# -*- coding: utf-8 -*-
"""Idiomas del Sankey: una fuente por idioma en tools/i18n/<locale>.json → stringResources y src/strings.ts.

SPEC §8 (44 idiomas, decisión de Tino 07-12-2026). Hito 0: la infraestructura y los 12 idiomas de la cartera; las claves
nuevas solo en inglés (fallback locale → idioma base → en-US). Los 32 restantes se añaden creando su json: el script
recoge cualquier tools/i18n/*.json y lo registra en pbiviz.json.

  python tools/gen_capabilities.py      # capabilities.json + tools/caps_en.json
  python tools/extract_ui.py            # tools/ui_en.json (textos propios del visual: t("Clave", "inglés"))
  python tools/i18n_build.py            # tools/i18n/en-US.json + stringResources/* + src/strings.ts + pbiviz.json
  python tools/i18n_build.py --seed     # (una vez) siembra los json desde las traducciones de StackedColumn por texto inglés

Reglas (auditor, pendiente): sin claves vacías, placeholders {0} iguales que en inglés, códigos de idioma de Power BI.
Las traducciones se emparejan por TEXTO inglés al sembrar ("Show", "Font"... se repiten), nunca por clave.
"""
import io, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
I18N = os.path.join(ROOT, "tools", "i18n")
SEED_REPO = os.path.join(os.path.dirname(ROOT), "StackedColumn")


def load(p):
    return json.load(io.open(p, encoding="utf-8"))


def dump(p, obj):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    io.open(p, "w", encoding="utf-8", newline="\n").write(json.dumps(obj, indent=2, ensure_ascii=False, sort_keys=True) + "\n")


def placeholders(s):
    return sorted(re.findall(r"\{\d+\}", s))


def seed(en):
    """Traducciones de StackedColumn (panel + bundle) emparejadas por texto inglés."""
    caps = load(os.path.join(SEED_REPO, "tools", "caps_en.json"))
    ui = load(os.path.join(SEED_REPO, "tools", "ui_en.json"))
    src = io.open(os.path.join(SEED_REPO, "src", "strings.ts"), encoding="utf-8").read()
    body = src[src.index("= {") + 2: src.rindex("}") + 1]
    strings = json.loads(re.sub(r",(\s*})", r"\1", body))
    for d in os.listdir(os.path.join(SEED_REPO, "stringResources")):
        if d == "en-US":
            continue
        res = load(os.path.join(SEED_REPO, "stringResources", d, "resources.resjson"))
        by_text = {}
        for k, t in caps.items():
            if k in res and res[k]:
                by_text.setdefault(t, res[k])
        for k, t in ui.items():
            v = strings.get(d, {}).get(k)
            if v:
                by_text.setdefault(t, v)
        out = {}
        for k, t in en.items():
            v = by_text.get(t)
            if v and placeholders(v) == placeholders(t):
                out[k] = v
        p = os.path.join(I18N, d + ".json")
        if os.path.exists(p):
            old = load(p)
            out.update(old)  # lo ya revisado a mano manda
        dump(p, out)
        print(f"  seed {d}: {len(out)} de {len(en)} claves")


def main():
    caps = load(os.path.join(ROOT, "tools", "caps_en.json"))
    ui = load(os.path.join(ROOT, "tools", "ui_en.json"))
    en = dict(caps)
    en.update(ui)
    dump(os.path.join(I18N, "en-US.json"), en)
    if "--seed" in sys.argv:
        seed(en)
    locales = sorted(f[:-5] for f in os.listdir(I18N) if f.endswith(".json"))
    problems = []
    strings = {}
    for loc in locales:
        tr = load(os.path.join(I18N, loc + ".json"))
        if loc != "en-US":
            for k, v in tr.items():
                if k not in en:
                    problems.append(f"{loc}: clave que ya no existe {k}")
                elif not str(v).strip():
                    problems.append(f"{loc}: vacía {k}")
                elif placeholders(v) != placeholders(en[k]):
                    problems.append(f"{loc}: placeholders distintos en {k}")
        # Panel: solo claves de capabilities; las que falten caen al displayName inglés de capabilities.
        res = {k: tr[k] for k in caps if k in tr and str(tr[k]).strip()}
        dump(os.path.join(ROOT, "stringResources", loc, "resources.resjson"), res)
        if loc != "en-US":
            own = {k: tr[k] for k in ui if k in tr and str(tr[k]).strip()}
            if own:
                strings[loc] = own
    # Bundle: textos propios (Power BI Desktop solo traduce con getDisplayName las claves de capabilities).
    lines = ["/**",
             " * Traducciones de los textos que escribe el propio visual (pantalla de inicio, avisos, línea de estado, tooltips).",
             " * Power BI Desktop solo resuelve con getDisplayName las claves declaradas en capabilities.json, así",
             " * que estas viajan en el bundle. Generado por tools/i18n_build.py desde tools/i18n/*.json: no editar a mano.",
             " */",
             "export const STRINGS: Record<string, Record<string, string>> = " + json.dumps(strings, indent=4, ensure_ascii=False, sort_keys=True) + ";", ""]
    io.open(os.path.join(ROOT, "src", "strings.ts"), "w", encoding="utf-8", newline="\n").write("\n".join(lines))
    pb = load(os.path.join(ROOT, "pbiviz.json"))
    pb["stringResources"] = ["stringResources/en-US/resources.resjson"] + [f"stringResources/{l}/resources.resjson" for l in locales if l != "en-US"]
    io.open(os.path.join(ROOT, "pbiviz.json"), "w", encoding="utf-8", newline="\n").write(json.dumps(pb, indent=2, ensure_ascii=False) + "\n")
    tot = {l: len(load(os.path.join(I18N, l + ".json"))) for l in locales}
    print("idiomas:", len(locales), "· claves en inglés:", len(en), "· traducidas:", ", ".join(f"{l} {n}" for l, n in tot.items() if l != "en-US"))
    for p in problems:
        print("  AVISO", p)


if __name__ == "__main__":
    main()
