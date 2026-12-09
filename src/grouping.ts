"use strict";

/*
 * Agrupar y plegar (NET07 + NET08, SPEC §3). Se hace ANTES del modelo, cambiando el nombre de cada fila en cada etapa:
 *
 *  - Small nodes (gratis): en cada etapa, los valores por debajo de un % del total de la etapa o fuera de los N mayores se
 *    juntan en «Other (+k)». Solo si son dos o más (agrupar uno no resume nada). El grupo se despliega con su botón.
 *  - Collapse downstream (gratis, modo etapas): todo lo que viene después de un nodo se resume en «From X (n)», con n = nodos
 *    distintos que quedan dentro; la fila termina ahí.
 *
 * By field (Pro, rol Node group): el campo es un padre de los nodos (Región dentro de Zona). En etapas se aplica a la etapa
 *    cuyos valores pertenecen cada uno a un solo grupo (la más fina si hay varias); en pares, a los destinos puros o, si no
 *    encajan, a los orígenes puros; en balance no se aplica (allí está Concept group). Cada grupo se despliega por separado.
 * (Blank) nunca entra en un grupo: esconder el dato que falta dentro de «Other» no sería honesto.
 * El volumen se conserva siempre: un grupo suma sus miembros y lleva todas sus filas (la selección filtra todas).
 * Pares: solo se agrupan orígenes puros (sin entradas) y destinos puros (sin salidas); un nodo intermedio agrupado crearía
 * ciclos falsos. Balance: ingresos pequeños y costes pequeños, cada uno con su grupo.
 */

import { SEP, balanceKey } from "./model";

export interface GroupOpts {
    mode: string;            // "off" | "small" | "field"
    pct: number;             // % de la etapa
    topN: number;            // 0 = sin tope
    label: string;           // «Other»
    fromLabel: string;       // «From»
    expanded: Set<string>;   // ids de grupo desplegados
    collapsed: Set<string>;  // claves de nodo plegadas (etapas)
    field?: ((i: number) => string | null) | null; // valor del rol Node group en la fila i
}

export interface GroupInfo { id: string; members: string[]; }

export interface GroupOut {
    stage?: (c: number, i: number) => string | null;
    stageEnd?: (c: number, i: number) => boolean;
    src?: (i: number) => string;
    tgt?: (i: number) => string;
    concept?: (i: number) => string;
    /** Clave del nodo grupo (plegado) → grupo. */
    groups: Map<string, GroupInfo>;
    /** Grupos desplegados: id → claves de sus miembros (para el botón «agrupar otra vez»). */
    expandedMembers: Map<string, string[]>;
    /** Clave del nodo «From X» → clave del nodo plegado. */
    from: Map<string, string>;
    /** Nodos escondidos dentro de grupos plegados. */
    hidden: number;
    /** By field sin sitio donde aplicarse: "nostage" (ninguna etapa cabe en el campo) o "balance". */
    fieldNote: string;
}

const ZW = "​"; // distingue dos grupos con el mismo texto visible (pares: orígenes / destinos; balance: ingresos / costes)

/**
 * Valores pequeños de un mapa nombre → suma: por % del total o fuera de los N mayores. Vacío si queda uno solo.
 * `total`: base del %, si no es la suma del propio mapa (pares: el total de los flujos, no solo el de los extremos).
 */
function smallSet(sums: Map<string, number>, pct: number, topN: number, total?: number): Set<string> {
    const tot = total ?? Array.from(sums.values()).reduce((a, b) => a + b, 0);
    const ranked = Array.from(sums.entries()).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const out = new Set<string>();
    ranked.forEach(([nm, v], ix) => {
        if ((pct > 0 && v < (pct / 100) * tot) || (topN > 0 && ix >= topN)) out.add(nm);
    });
    return out.size >= 2 ? out : new Set<string>();
}

const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) || 0) + v);

/** nombre → grupo si cada nombre tiene un solo grupo en todas sus filas (y hay menos grupos que nombres); si no, null. */
function nesting(n: number, ok: (i: number) => boolean, name: (i: number) => string | null, field: (i: number) => string | null): Map<string, string> | null {
    const m = new Map<string, string>();
    for (let i = 0; i < n; i++) {
        if (!ok(i)) continue;
        const nm = name(i), g = field(i);
        if (nm === null || g === null) continue;
        const prev = m.get(nm);
        if (prev === undefined) m.set(nm, g);
        else if (prev !== g) return null;
    }
    return m.size && new Set(m.values()).size < m.size ? m : null;
}

/**
 * Aplica By field sobre un mapa nombre → grupo: cada grupo con dos o más miembros se pliega en «Grupo (+k)» salvo que
 * esté desplegado. `keyOf` da la clave de nodo de un nombre; `prefix`, el id del grupo.
 */
function applyField(nest: Map<string, string>, prefix: string, suffix: string, keyOf: (nm: string) => string, o: GroupOpts, out: GroupOut, into: Map<string, string>): void {
    const by = new Map<string, string[]>();
    nest.forEach((g, nm) => { const a = by.get(g); if (a) a.push(nm); else by.set(g, [nm]); });
    by.forEach((names, g) => {
        if (names.length < 2) return;
        const id = prefix + SEP + g;
        const members = names.map(keyOf);
        if (o.expanded.has(id)) { out.expandedMembers.set(id, members); return; }
        const gname = g + " (+" + names.length + ")" + suffix;
        names.forEach(nm => into.set(nm, gname));
        out.groups.set(keyOf(gname), { id, members });
        out.hidden += names.length;
    });
}

export function groupStages(n: number, K: number, value: (i: number) => number | null, stage: (c: number, i: number) => string | null, o: GroupOpts): GroupOut {
    const out: GroupOut = { groups: new Map(), expandedMembers: new Map(), from: new Map(), hidden: 0, fieldNote: "" };
    const pos = (i: number) => { const v = value(i); return v !== null && isFinite(v) && v > 0 ? v : 0; };
    // 1. Agrupar pequeños por etapa.
    const rename: Map<string, string>[] = Array.from({ length: K }, () => new Map());
    if (o.mode === "field" && o.field) {
        let best: Map<string, string> | null = null, bestC = -1;
        for (let c = 0; c < K; c++) {
            const nest = nesting(n, i => pos(i) > 0, i => stage(c, i), o.field);
            if (nest && (!best || nest.size > best.size)) { best = nest; bestC = c; }
        }
        if (best) applyField(best, "f" + bestC, "", nm => "s" + bestC + SEP + nm, o, out, rename[bestC]);
        else out.fieldNote = "nostage";
    }
    if (o.mode === "small") {
        for (let c = 0; c < K; c++) {
            const sums = new Map<string, number>();
            for (let i = 0; i < n; i++) { const v = pos(i); const nm = stage(c, i); if (v && nm !== null) add(sums, nm, v); }
            const small = smallSet(sums, o.pct, o.topN);
            if (!small.size) continue;
            const id = "s" + c;
            const gname = o.label + " (+" + small.size + ")";
            const members = Array.from(small).map(nm => "s" + c + SEP + nm);
            if (o.expanded.has(id)) { out.expandedMembers.set(id, members); continue; }
            small.forEach(nm => rename[c].set(nm, gname));
            out.groups.set("s" + c + SEP + gname, { id, members });
            out.hidden += small.size;
        }
    }
    const lab = (c: number, i: number) => { const nm = stage(c, i); return nm === null ? null : (rename[c].get(nm) ?? nm); };
    // 2. Plegar ramas: la primera etapa plegada del camino manda; después, «From X (n)» y fin.
    const rows: (string | null)[][] = [];
    const endAt = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) { const r: (string | null)[] = []; for (let c = 0; c < K; c++) r.push(lab(c, i)); rows.push(r); }
    if (o.collapsed.size && K > 1) {
        const firstCol = (r: (string | null)[]) => { for (let c = 0; c < K - 1; c++) if (r[c] !== null && o.collapsed.has("s" + c + SEP + r[c])) return c; return -1; };
        const inside = new Map<string, Set<string>>();
        const hit = new Int32Array(n).fill(-1);
        for (let i = 0; i < n; i++) {
            if (!pos(i)) continue;
            const c = firstCol(rows[i]);
            if (c < 0) continue;
            hit[i] = c;
            const k = "s" + c + SEP + rows[i][c];
            let set = inside.get(k);
            if (!set) { set = new Set(); inside.set(k, set); }
            for (let d = c + 1; d < K; d++) if (rows[i][d] !== null) set.add(d + SEP + rows[i][d]);
        }
        for (let i = 0; i < n; i++) {
            const c = hit[i];
            if (c < 0) continue;
            const nm = rows[i][c];
            const k = "s" + c + SEP + nm;
            const cnt = inside.get(k)?.size ?? 0;
            if (!cnt) continue;
            const fname = o.fromLabel + " " + nm + " (" + cnt + ")";
            rows[i][c + 1] = fname;
            for (let d = c + 2; d < K; d++) rows[i][d] = null;
            endAt[i] = c + 1;
            out.from.set("s" + (c + 1) + SEP + fname, k);
        }
    }
    out.stage = (c, i) => rows[i][c];
    out.stageEnd = (c, i) => endAt[i] === c;
    return out;
}

export function groupPairs(n: number, value: (i: number) => number | null, src: (i: number) => string, tgt: (i: number) => string, o: GroupOpts): GroupOut {
    const out: GroupOut = { groups: new Map(), expandedMembers: new Map(), from: new Map(), hidden: 0, fieldNote: "" };
    const inS = new Map<string, number>(), outS = new Map<string, number>();
    let flowTot = 0;
    for (let i = 0; i < n; i++) {
        const v = value(i);
        if (v === null || !isFinite(v) || v <= 0) continue;
        add(outS, src(i), v); add(inS, tgt(i), v);
        flowTot += v;
    }
    const rs = new Map<string, string>(), rt = new Map<string, string>();
    if (o.mode === "small") {
        const pureSrc = new Map(Array.from(outS.entries()).filter(([k]) => !inS.has(k)));
        const pureTgt = new Map(Array.from(inS.entries()).filter(([k]) => !outS.has(k)));
        const side = (sums: Map<string, number>, id: string, suffix: string, into: Map<string, string>) => {
            const small = smallSet(sums, o.pct, o.topN, flowTot);
            if (!small.size) return;
            const gname = o.label + " (+" + small.size + ")" + suffix;
            const members = Array.from(small).map(nm => "p" + SEP + nm);
            if (o.expanded.has(id)) { out.expandedMembers.set(id, members); return; }
            small.forEach(nm => into.set(nm, gname));
            out.groups.set("p" + SEP + gname, { id, members });
            out.hidden += small.size;
        };
        side(pureSrc, "psrc", ZW, rs);
        side(pureTgt, "ptgt", "", rt);
    }
    if (o.mode === "field" && o.field) {
        const ok = (i: number) => { const v = value(i); return v !== null && isFinite(v) && v > 0; };
        const pureT = (i: number) => (ok(i) && !outS.has(tgt(i)) ? tgt(i) : null);
        const pureS = (i: number) => (ok(i) && !inS.has(src(i)) ? src(i) : null);
        const nt = nesting(n, ok, pureT, o.field);
        const ns = nt ? null : nesting(n, ok, pureS, o.field);
        if (nt) applyField(nt, "pft", "", nm => "p" + SEP + nm, o, out, rt);
        else if (ns) applyField(ns, "pfs", ZW, nm => "p" + SEP + nm, o, out, rs);
        else out.fieldNote = "nostage";
    }
    out.src = i => { const nm = src(i); return rs.get(nm) ?? nm; };
    out.tgt = i => { const nm = tgt(i); return rt.get(nm) ?? nm; };
    return out;
}

export function groupBalance(n: number, value: (i: number) => number | null, concept: (i: number) => string, costsPositive: boolean, o: GroupOpts,
    group: ((i: number) => string) | null = null, groupOrder: string[] = []): GroupOut {
    const out: GroupOut = { groups: new Map(), expandedMembers: new Map(), from: new Map(), hidden: 0, fieldNote: "" };
    const sign = (i: number) => { let v = value(i); if (v === null || !isFinite(v) || v === 0) return 0; if (costsPositive) v = -v; return v > 0 ? 1 : -1; };
    // Con subtotales (Concept group) se agrupa dentro de cada grupo: «Other» nunca mezcla costes de dos subtotales.
    const gnames: string[] = groupOrder.slice();
    const gi = (i: number) => { if (!group) return -1; const g = group(i); let k = gnames.indexOf(g); if (k < 0) { k = gnames.length; gnames.push(g); } return k; };
    const inc = new Map<number, Map<string, number>>(), cost = new Map<number, Map<string, number>>();
    const bucket = (m: Map<number, Map<string, number>>, g: number) => { let b = m.get(g); if (!b) { b = new Map(); m.set(g, b); } return b; };
    for (let i = 0; i < n; i++) {
        const sg = sign(i);
        if (!sg) continue;
        const g = gi(i); // solo filas con importe: el mismo índice de grupo que el modelo
        add(bucket(sg > 0 ? inc : cost, g), concept(i), Math.abs(value(i)));
    }
    const ri = new Map<string, string>(), rc = new Map<string, string>();
    const rk = (g: number, nm: string) => g + SEP + nm;
    if (o.mode === "small") {
        const side = (sums: Map<string, number>, g: number, id: string, kind: "i" | "c", suffix: string, into: Map<string, string>) => {
            const small = smallSet(sums, o.pct, o.topN);
            if (!small.size) return;
            const gname = o.label + " (+" + small.size + ")" + suffix;
            const members = Array.from(small).map(nm => balanceKey(kind, nm, g));
            if (o.expanded.has(id)) { out.expandedMembers.set(id, members); return; }
            small.forEach(nm => into.set(rk(g, nm), gname));
            out.groups.set(balanceKey(kind, gname, g), { id, members });
            out.hidden += small.size;
        };
        // El sufijo invisible separa «Other» de ingresos y de costes, y el de cada grupo (mismo texto visible).
        inc.forEach((sums, g) => side(sums, g, "binc" + (g >= 0 ? g : ""), "i", ZW.repeat(2 * (g + 1)), ri));
        cost.forEach((sums, g) => side(sums, g, "bcost" + (g >= 0 ? g : ""), "c", ZW.repeat(2 * (g + 1) + 1), rc));
    }
    if (o.mode === "field") out.fieldNote = "balance";
    out.concept = i => { const nm = concept(i); const sg = sign(i); const k = rk(group ? gnames.indexOf(group(i)) : -1, nm); return (sg > 0 ? ri.get(k) : sg < 0 ? rc.get(k) : undefined) ?? nm; };
    return out;
}
