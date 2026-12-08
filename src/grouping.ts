"use strict";

/*
 * Agrupar y plegar (NET07 + NET08, SPEC §3). Se hace ANTES del modelo, cambiando el nombre de cada fila en cada etapa:
 *
 *  - Small nodes (gratis): en cada etapa, los valores por debajo de un % del total de la etapa o fuera de los N mayores se
 *    juntan en «Other (+k)». Solo si son dos o más (agrupar uno no resume nada). El grupo se despliega con su botón.
 *  - Collapse downstream (gratis, modo etapas): todo lo que viene después de un nodo se resume en «From X (n)», con n = nodos
 *    distintos que quedan dentro; la fila termina ahí.
 *
 * (Blank) nunca entra en un grupo: esconder el dato que falta dentro de «Other» no sería honesto.
 * El volumen se conserva siempre: un grupo suma sus miembros y lleva todas sus filas (la selección filtra todas).
 * Pares: solo se agrupan orígenes puros (sin entradas) y destinos puros (sin salidas); un nodo intermedio agrupado crearía
 * ciclos falsos. Balance: ingresos pequeños y costes pequeños, cada uno con su grupo.
 */

import { SEP } from "./model";

export interface GroupOpts {
    mode: string;            // "off" | "small"
    pct: number;             // % de la etapa
    topN: number;            // 0 = sin tope
    label: string;           // «Other»
    fromLabel: string;       // «From»
    expanded: Set<string>;   // ids de grupo desplegados
    collapsed: Set<string>;  // claves de nodo plegadas (etapas)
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

export function groupStages(n: number, K: number, value: (i: number) => number | null, stage: (c: number, i: number) => string | null, o: GroupOpts): GroupOut {
    const out: GroupOut = { groups: new Map(), expandedMembers: new Map(), from: new Map(), hidden: 0 };
    const pos = (i: number) => { const v = value(i); return v !== null && isFinite(v) && v > 0 ? v : 0; };
    // 1. Agrupar pequeños por etapa.
    const rename: Map<string, string>[] = Array.from({ length: K }, () => new Map());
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
    const out: GroupOut = { groups: new Map(), expandedMembers: new Map(), from: new Map(), hidden: 0 };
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
    out.src = i => { const nm = src(i); return rs.get(nm) ?? nm; };
    out.tgt = i => { const nm = tgt(i); return rt.get(nm) ?? nm; };
    return out;
}

export function groupBalance(n: number, value: (i: number) => number | null, concept: (i: number) => string, costsPositive: boolean, o: GroupOpts): GroupOut {
    const out: GroupOut = { groups: new Map(), expandedMembers: new Map(), from: new Map(), hidden: 0 };
    const sign = (i: number) => { let v = value(i); if (v === null || !isFinite(v) || v === 0) return 0; if (costsPositive) v = -v; return v > 0 ? 1 : -1; };
    const inc = new Map<string, number>(), cost = new Map<string, number>();
    for (let i = 0; i < n; i++) {
        const sg = sign(i);
        if (sg) add(sg > 0 ? inc : cost, concept(i), Math.abs(value(i)));
    }
    const ri = new Map<string, string>(), rc = new Map<string, string>();
    if (o.mode === "small") {
        const side = (sums: Map<string, number>, id: string, kind: string, suffix: string, into: Map<string, string>) => {
            const small = smallSet(sums, o.pct, o.topN);
            if (!small.size) return;
            const gname = o.label + " (+" + small.size + ")" + suffix;
            const members = Array.from(small).map(nm => "b" + SEP + kind + SEP + nm);
            if (o.expanded.has(id)) { out.expandedMembers.set(id, members); return; }
            small.forEach(nm => into.set(nm, gname));
            out.groups.set("b" + SEP + kind + SEP + gname, { id, members });
            out.hidden += small.size;
        };
        side(inc, "binc", "i", "", ri);
        side(cost, "bcost", "c", ZW, rc);
    }
    out.concept = i => { const nm = concept(i); const sg = sign(i); return (sg > 0 ? ri.get(nm) : sg < 0 ? rc.get(nm) : undefined) ?? nm; };
    return out;
}
