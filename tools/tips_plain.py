# -*- coding: utf-8 -*-
"""docs/TIPS-AND-HINTS.md → docs/TIPS-AND-HINTS-PLAIN.txt (texto plano para el campo Hints del .pbix / Partner Center)."""
import os, re
D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs")
out, tabla = [], []


def volcar():
    if not tabla:
        return
    w = [max(len(f[i]) for f in tabla) for i in range(2)]
    out.extend("  " + f[0].ljust(w[0] + 2) + f[1].ljust(w[1] + 2) + f[2] for f in tabla)
    tabla.clear()


for l in open(os.path.join(D, "TIPS-AND-HINTS.md"), encoding="utf-8").read().split("\n"):
    l = re.sub(r"<(https?://[^>]+)>", r"\1", l).replace("—", "--").replace("→", "->").replace("…", "...")
    if l.startswith("|"):
        c = [x.strip() for x in l.strip("|").split("|")]
        if not set(c[0]) <= {"-"}:
            tabla.append(c)
        continue
    volcar()
    m = re.match(r"(#+) (.*)", l)
    if m:
        t = m.group(2).upper()
        out += [t, ("=" if len(m.group(1)) == 1 else "-") * len(t)]
    else:
        out.append(l)
volcar()
open(os.path.join(D, "TIPS-AND-HINTS-PLAIN.txt"), "w", encoding="utf-8").write("\n".join(out))
