# -*- coding: utf-8 -*-
"""Auditor de idiomas del Sankey (SPEC §8). Sale con código 1 si hay errores; build-test.js lo pasa antes de empaquetar.

Comprueba:
  - Los idiomas son códigos de Power BI (los 44); avisa de los que faltan.
  - Cada tools/i18n/<locale>.json tiene las mismas claves que en-US, ninguna vacía, los mismos {0} {1}, sin marcas de
    control bidi (la dirección la pone el visual) y, en árabe y hebreo, sin «→» (en RTL se lee al revés: «←»).
  - stringResources/<locale>/resources.resjson existe con todas las claves de capabilities; pbiviz.json los lista todos.
  - src/strings.ts lleva todos los idiomas con todas las claves propias del visual.

  python tools/audit_i18n.py
"""
import io, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
I18N = os.path.join(ROOT, "tools", "i18n")
POWERBI = ["ar-SA", "bg-BG", "ca-ES", "cs-CZ", "da-DK", "de-DE", "el-GR", "en-US", "es-ES", "et-EE", "eu-ES", "fi-FI",
           "fr-FR", "gl-ES", "he-IL", "hi-IN", "hr-HR", "hu-HU", "id-ID", "it-IT", "ja-JP", "kk-KZ", "ko-KR", "lt-LT",
           "lv-LV", "ms-MY", "nb-NO", "nl-NL", "pl-PL", "pt-BR", "pt-PT", "ro-RO", "ru-RU", "sk-SK", "sl-SI",
           "sr-Cyrl-RS", "sr-Latn-RS", "sv-SE", "th-TH", "tr-TR", "uk-UA", "vi-VN", "zh-CN", "zh-TW"]
RTL = {"ar-SA", "he-IL"}
BIDI = re.compile("[‎‏‪-‮⁦-⁩]")


def load(p):
    return json.load(io.open(p, encoding="utf-8"))


def ph(s):
    return sorted(re.findall(r"\{\d+\}", s))


def main():
    err, warn = [], []
    en = load(os.path.join(I18N, "en-US.json"))
    caps = load(os.path.join(ROOT, "tools", "caps_en.json"))
    ui = load(os.path.join(ROOT, "tools", "ui_en.json"))
    locales = sorted(f[:-5] for f in os.listdir(I18N) if f.endswith(".json"))
    for loc in locales:
        if loc not in POWERBI:
            err.append(f"{loc}: no es un código de idioma de Power BI")
    for loc in POWERBI:
        if loc not in locales:
            warn.append(f"{loc}: sin traducir (cae al idioma base o al inglés)")
    for loc in locales:
        if loc == "en-US":
            continue
        tr = load(os.path.join(I18N, loc + ".json"))
        miss = [k for k in en if k not in tr]
        extra = [k for k in tr if k not in en]
        if miss:
            err.append(f"{loc}: faltan {len(miss)} claves ({', '.join(miss[:4])}…)")
        if extra:
            err.append(f"{loc}: claves que ya no existen: {', '.join(extra[:4])}")
        for k, v in tr.items():
            if k not in en:
                continue
            if not str(v).strip():
                err.append(f"{loc}: vacía {k}")
            elif ph(v) != ph(en[k]):
                err.append(f"{loc}: marcadores distintos en {k}")
            if BIDI.search(str(v)):
                err.append(f"{loc}: marca de control bidi en {k}")
            if loc in RTL and "→" in str(v):
                err.append(f"{loc}: «→» en un idioma RTL ({k}); usar «←»")
        res_p = os.path.join(ROOT, "stringResources", loc, "resources.resjson")
        if not os.path.exists(res_p):
            err.append(f"{loc}: falta {os.path.relpath(res_p, ROOT)} (pasar tools/i18n_build.py)")
        else:
            res = load(res_p)
            lack = [k for k in caps if k not in res]
            if lack:
                err.append(f"{loc}: resources.resjson sin {len(lack)} claves de capabilities (pasar tools/i18n_build.py)")
    pb = load(os.path.join(ROOT, "pbiviz.json"))
    listed = set(pb.get("stringResources", []))
    for loc in locales:
        if f"stringResources/{loc}/resources.resjson" not in listed:
            err.append(f"{loc}: no está en pbiviz.json → stringResources")
    src = io.open(os.path.join(ROOT, "src", "strings.ts"), encoding="utf-8").read()
    body = src[src.index("= {") + 2: src.rindex("}") + 1]
    strings = json.loads(body)
    for loc in locales:
        if loc == "en-US":
            continue
        lack = [k for k in ui if k not in strings.get(loc, {})]
        if lack:
            err.append(f"{loc}: src/strings.ts sin {len(lack)} textos propios (pasar tools/i18n_build.py)")
    for w in warn:
        print("  AVISO", w)
    for e in err:
        print("  ERROR", e)
    print(f"idiomas: {len(locales)} de {len(POWERBI)} · errores: {len(err)} · avisos: {len(warn)}")
    return 1 if err else 0


if __name__ == "__main__":
    sys.exit(main())
