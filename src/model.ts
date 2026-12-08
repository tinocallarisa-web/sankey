"use strict";

/*
 * Modelo del Sankey (SPEC §1, §2 y §4): de las filas del dataView a nodos y cintas, sin dibujar nada.
 *
 *  - Pares (Source + Target): un nodo por nombre; el mismo nombre como origen y destino es el mismo nodo (así hay ciclos).
 *    Columnas por profundidad (camino más largo desde los orígenes) tras romper los ciclos con un DFS estable por nombre:
 *    la cinta que cierra un ciclo queda marcada como retorno (se dibuja como arco por debajo). A→A es un bucle que cuenta
 *    una vez en el alto del nodo (entra y sale el mismo valor: max(in, out) lo cuenta una sola vez).
 *  - Etapas (Stages 2–10): un nodo por columna y valor; el mismo nombre en dos etapas son dos nodos. Cada fila es un
 *    recorrido completo, así que se puede rastrear de verdad. Etapa vacía: (Blank) / saltar / terminar.
 *  - Balance (Concept + importe con signo): positivos → Total income → negativos y Result. Con pérdida, «Loss» entra por
 *    la izquierda para cuadrar.
 *
 * Honestidad del dato: el cero no se dibuja y se cuenta; los negativos (fuera de balance) se excluyen y se cuentan con su
 * suma; nunca valor absoluto a escondidas. Entradas ≠ salidas: el nodo mide el mayor y el hueco se nombra.
 */

export type DataMode = "pairs" | "stages" | "balance";
export type NodeKind = "node" | "income" | "cost" | "total" | "result" | "loss";

export interface MNode {
    key: string;
    /** Columna: profundidad (pares) o etapa (etapas, balance). */
    col: number;
    name: string;
    kind: NodeKind;
    inV: number;
    outV: number;
    /** Valor de las filas que pasan por el nodo (etapas): cubre los recorridos que terminan aquí. */
    thru: number;
    /** Alto del nodo: el mayor de entradas, salidas y paso. */
    size: number;
    hlIn: number;
    hlOut: number;
    hlThru: number;
    /** Filas del nodo (identidades, tooltips, rastreo). */
    rows: number[];
    /** Pares: filas en las que el nodo es origen / destino (dos identidades: Source = A o Target = A). */
    srcRows: number[];
    tgtRows: number[];
    /** Etapas: índice de la etapa (columna de categoría). Balance: -1. */
    stage: number;
    /** Primera fila en la que aparece: orden «Data model» (Power BI manda las filas ordenadas por el modelo). */
    first: number;
    /** Comparison (Pro): el mismo cálculo con la medida de comparación; null si no hay medida. */
    cmp?: number | null;
}

export interface MLink {
    key: string;
    s: string;
    t: string;
    value: number;
    hl: number | null;
    rows: number[];
    /** Cierra un ciclo (pares): se dibuja como arco por debajo, con flecha. */
    back: boolean;
    /** A→A. */
    self: boolean;
    /** Etapas: etapas de origen y destino (para la identidad de la cinta). */
    sStage: number;
    tStage: number;
    /** Comparison (Pro): suma de la medida de comparación en las filas de la cinta. */
    cmp?: number | null;
}

export interface BalanceInfo { income: number; costs: number; result: number; loss: boolean; }

export interface Stats {
    rows: number;
    zeros: number;
    negN: number;
    negSum: number;
    /** Nodos con entradas y salidas distintas (los dos > 0). */
    imbalanced: number;
    /** Balance: conceptos con filas de los dos signos (no se compensan en silencio). */
    bothSign: { name: string; pos: number; neg: number }[];
    /** Recorridos de una sola etapa (sin cinta) en el modo etapas. */
    loose: number;
}

export interface Model {
    mode: DataMode;
    nodes: MNode[];
    byKey: Map<string, MNode>;
    links: MLink[];
    ncol: number;
    hasHl: boolean;
    stats: Stats;
    balance: BalanceInfo | null;
}

export interface ModelInput {
    mode: DataMode;
    n: number;
    value: (i: number) => number | null;
    highlight: ((i: number) => number | null) | null;
    /** Pares */
    src?: (i: number) => string;
    tgt?: (i: number) => string;
    /** Etapas: nombre del valor de la etapa c en la fila i, o null si está vacío. */
    stage?: (c: number, i: number) => string | null;
    stageCount?: number;
    /** Plegado (Collapse downstream): la fila termina en la etapa c. */
    stageEnd?: (c: number, i: number) => boolean;
    blankStage?: string;
    blankLabel?: string;
    /** Balance */
    concept?: (i: number) => string;
    costsPositive?: boolean;
    labels?: { total: string; totalLoss: string; result: string; loss: string };
}

export const SEP = "\u0001";
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function newNode(key: string, name: string, col: number, kind: NodeKind, first: number, stage = -1): MNode {
    return { key, col, name, kind, inV: 0, outV: 0, thru: 0, size: 0, hlIn: 0, hlOut: 0, hlThru: 0, rows: [], srcRows: [], tgtRows: [], stage, first };
}

export function buildModel(inp: ModelInput): Model {
    const stats: Stats = { rows: inp.n, zeros: 0, negN: 0, negSum: 0, imbalanced: 0, bothSign: [], loose: 0 };
    const byKey = new Map<string, MNode>();
    const links = new Map<string, MLink>();
    const hasHl = !!inp.highlight;
    let balance: BalanceInfo | null = null;

    const node = (key: string, name: string, col: number, kind: NodeKind, i: number, stage = -1): MNode => {
        let nd = byKey.get(key);
        if (!nd) { nd = newNode(key, name, col, kind, i, stage); byKey.set(key, nd); }
        return nd;
    };
    const link = (s: MNode, t: MNode, v: number, h: number, i: number, sStage = -1, tStage = -1): MLink => {
        const key = s.key + "\u0002" + t.key;
        let l = links.get(key);
        if (!l) { l = { key, s: s.key, t: t.key, value: 0, hl: hasHl ? 0 : null, rows: [], back: false, self: s.key === t.key, sStage, tStage }; links.set(key, l); }
        l.value += v;
        if (hasHl) l.hl += h;
        if (i >= 0) l.rows.push(i);
        s.outV += v; t.inV += v;
        s.hlOut += h; t.hlIn += h;
        return l;
    };
    const hlOf = (i: number) => {
        if (!inp.highlight) return 0;
        const h = inp.highlight(i);
        return h !== null && isFinite(h) && h > 0 ? h : 0;
    };

    if (inp.mode === "pairs") {
        for (let i = 0; i < inp.n; i++) {
            const v = inp.value(i);
            if (v === null || !isFinite(v) || v === 0) { stats.zeros++; continue; }
            if (v < 0) { stats.negN++; stats.negSum += v; continue; }
            const sn = inp.src(i), tn = inp.tgt(i);
            const s = node("p" + SEP + sn, sn, 0, "node", i), t = node("p" + SEP + tn, tn, 0, "node", i);
            s.srcRows.push(i); t.tgtRows.push(i);
            s.rows.push(i); if (t !== s) t.rows.push(i);
            link(s, t, v, Math.min(hlOf(i), v), i);
        }
        assignDepth(Array.from(byKey.values()), Array.from(links.values()));
    } else if (inp.mode === "stages") {
        const K = inp.stageCount || 0;
        const blank = inp.blankStage || "blank";
        for (let i = 0; i < inp.n; i++) {
            const v = inp.value(i);
            if (v === null || !isFinite(v) || v === 0) { stats.zeros++; continue; }
            if (v < 0) { stats.negN++; stats.negSum += v; continue; }
            const h = Math.min(hlOf(i), v);
            const path: MNode[] = [];
            for (let c = 0; c < K; c++) {
                let nm = inp.stage(c, i);
                if (nm === null) {
                    if (blank === "skip") continue;
                    if (blank === "end") break;
                    nm = inp.blankLabel || "(Blank)";
                }
                const nd = node("s" + c + SEP + nm, nm, c, "node", i, c);
                nd.thru += v; nd.hlThru += h; nd.rows.push(i);
                path.push(nd);
                if (inp.stageEnd && inp.stageEnd(c, i)) break;
            }
            if (path.length < 2) { stats.loose++; continue; }
            for (let k = 1; k < path.length; k++) link(path[k - 1], path[k], v, h, i, path[k - 1].stage, path[k].stage);
        }
    } else {
        // Balance: positivos a la izquierda, negativos a la derecha, por su signo (o al revés con «Costs stored as: Positive»).
        const pos = new Map<string, { v: number; h: number; rows: number[]; first: number }>();
        const neg = new Map<string, { v: number; h: number; rows: number[]; first: number }>();
        const order: string[] = [];
        for (let i = 0; i < inp.n; i++) {
            let v = inp.value(i);
            if (v === null || !isFinite(v) || v === 0) { stats.zeros++; continue; }
            if (inp.costsPositive) v = -v;
            const nm = inp.concept(i);
            if (order.indexOf(nm) < 0) order.push(nm);
            const m = v > 0 ? pos : neg;
            let e = m.get(nm);
            if (!e) { e = { v: 0, h: 0, rows: [], first: i }; m.set(nm, e); }
            e.v += Math.abs(v);
            const h = inp.highlight ? inp.highlight(i) : null;
            if (h !== null && isFinite(h)) e.h += Math.min(Math.abs(inp.costsPositive ? -h : h), Math.abs(v));
            e.rows.push(i);
        }
        let I = 0, C = 0;
        pos.forEach(e => { I += e.v; });
        neg.forEach(e => { C += e.v; });
        for (const nm of order) {
            const p = pos.get(nm), q = neg.get(nm);
            if (p && q) stats.bothSign.push({ name: nm, pos: p.v, neg: -q.v });
        }
        const L = inp.labels;
        const loss = C > I;
        if (I > 0 || C > 0) {
            const total = node("b" + SEP + "total", loss ? L.totalLoss : L.total, 1, "total", 0);
            for (const nm of order) {
                const e = pos.get(nm);
                if (!e) continue;
                const nd = node("b" + SEP + "i" + SEP + nm, nm, 0, "income", e.first);
                nd.rows = e.rows.slice();
                const l = link(nd, total, e.v, e.h, -1);
                l.rows = e.rows.slice();
            }
            if (loss) {
                const ln = node("b" + SEP + "loss", L.loss, 0, "loss", Number.MAX_SAFE_INTEGER);
                link(ln, total, C - I, 0, -1);
            } else if (I - C > 0) {
                const rn = node("b" + SEP + "result", L.result, 2, "result", -1);
                link(total, rn, I - C, 0, -1);
            }
            for (const nm of order) {
                const e = neg.get(nm);
                if (!e) continue;
                const nd = node("b" + SEP + "c" + SEP + nm, nm, 2, "cost", e.first);
                nd.rows = e.rows.slice();
                const l = link(total, nd, e.v, e.h, -1);
                l.rows = e.rows.slice();
            }
            total.rows = [];
        }
        balance = { income: I, costs: C, result: I - C, loss };
    }

    const nodes = Array.from(byKey.values());
    let ncol = 0;
    for (const nd of nodes) {
        nd.size = Math.max(nd.inV, nd.outV, nd.thru);
        ncol = Math.max(ncol, nd.col + 1);
        const a = nd.inV, b = nd.outV;
        if (inp.mode !== "balance" && a > 0 && b > 0 && Math.abs(a - b) > 1e-9 * Math.max(a, b)) stats.imbalanced++;
    }
    return { mode: inp.mode, nodes, byKey, links: Array.from(links.values()), ncol, hasHl, stats, balance };
}

/**
 * Pares: rompe ciclos con un DFS estable (raíces sin entradas por nombre, después el resto por nombre; vecinos por nombre)
 * y asigna la columna por el camino más largo desde los orígenes. El resultado no depende del orden de las filas.
 */
function assignDepth(nodes: MNode[], links: MLink[]): void {
    const out = new Map<string, MLink[]>();
    const byKey = new Map(nodes.map(n => [n.key, n] as [string, MNode]));
    nodes.forEach(n => { out.set(n.key, []); });
    for (const l of links) {
        if (l.self) continue;
        out.get(l.s).push(l);
    }
    out.forEach(list => list.sort((a, b) => cmp(byKey.get(a.t).name, byKey.get(b.t).name) || cmp(a.t, b.t)));
    const byName = nodes.slice().sort((a, b) => cmp(a.name, b.name) || cmp(a.key, b.key));
    // Ciclos (Eades–Lin–Smyth con pesos): se ordenan los nodos quitando sumideros (al final) y fuentes (al principio); si no
    // queda ninguno, va delante el de mayor salida − entrada. Retorno = flujo que va contra ese orden. Corta poco valor y no
    // depende de los nombres (con el corte por orden alfabético, cambiar los nombres convertía un flujo grande en retorno:
    // prueba con nombres alemanes, 08-12). Desempates por nombre y clave: mismo dato, mismo resultado.
    const alive = new Set(nodes.map(n => n.key));
    const inW = new Map<string, number>(), outW = new Map<string, number>();
    const inL = new Map<string, MLink[]>();
    nodes.forEach(n => { inW.set(n.key, 0); outW.set(n.key, 0); inL.set(n.key, []); });
    for (const l of links) {
        if (l.self) continue;
        outW.set(l.s, outW.get(l.s) + l.value); inW.set(l.t, inW.get(l.t) + l.value);
        inL.get(l.t).push(l);
    }
    const remove = (k: string) => {
        alive.delete(k);
        for (const l of out.get(k)) if (!l.self && alive.has(l.t)) inW.set(l.t, inW.get(l.t) - l.value);
        for (const l of inL.get(k)) if (!l.self && alive.has(l.s)) outW.set(l.s, outW.get(l.s) - l.value);
    };
    const eps = (k: string, m: Map<string, number>) => m.get(k) <= 1e-12;
    const s1: string[] = [], s2: string[] = [];
    while (alive.size) {
        let changed = true;
        while (changed) {
            changed = false;
            for (const n of byName) if (alive.has(n.key) && eps(n.key, outW)) { remove(n.key); s2.unshift(n.key); changed = true; }
            for (const n of byName) if (alive.has(n.key) && eps(n.key, inW)) { remove(n.key); s1.push(n.key); changed = true; }
        }
        if (!alive.size) break;
        let pick: MNode | null = null, best = -Infinity;
        for (const n of byName) {
            if (!alive.has(n.key)) continue;
            const d = outW.get(n.key) - inW.get(n.key);
            if (d > best) { best = d; pick = n; }
        }
        remove(pick.key); s1.push(pick.key);
    }
    const pos = new Map<string, number>();
    s1.concat(s2).forEach((k, i) => pos.set(k, i));
    for (const l of links) if (!l.self) l.back = pos.get(l.s) >= pos.get(l.t);
    // Camino más largo sobre el grafo sin retornos (Kahn).
    const deg = new Map<string, number>();
    nodes.forEach(n => deg.set(n.key, 0));
    const fwd = links.filter(l => !l.self && !l.back);
    fwd.forEach(l => deg.set(l.t, deg.get(l.t) + 1));
    const depth = new Map<string, number>();
    const queue = byName.filter(n => deg.get(n.key) === 0).map(n => n.key);
    queue.forEach(k => depth.set(k, 0));
    const fwdOut = new Map<string, MLink[]>();
    fwd.forEach(l => { const a = fwdOut.get(l.s); if (a) a.push(l); else fwdOut.set(l.s, [l]); });
    for (let q = 0; q < queue.length; q++) {
        const k = queue[q];
        for (const l of fwdOut.get(k) || []) {
            depth.set(l.t, Math.max(depth.get(l.t) ?? 0, (depth.get(k) ?? 0) + 1));
            deg.set(l.t, deg.get(l.t) - 1);
            if (deg.get(l.t) === 0) queue.push(l.t);
        }
    }
    nodes.forEach(n => { n.col = depth.get(n.key) ?? 0; });
}

/**
 * Comparison (SPEC §7): presupuesto o periodo anterior sobre las MISMAS filas que ya forman cada cinta y cada nodo. No crea
 * cintas: una fila con valor 0 o vacío no dibuja nada aunque tenga comparación (se cuenta aparte como «solo en la
 * comparación»). Negativos de la comparación fuera de balance: no cuentan, igual que en el valor.
 */
export function attachComparison(m: Model, cmpOf: (i: number) => number | null, costsPositive = false): void {
    const rowC = (i: number): number => {
        const c = cmpOf(i);
        if (c === null || !isFinite(c)) return 0;
        if (m.mode === "balance") return Math.abs(costsPositive ? -c : c);
        return c > 0 ? c : 0;
    };
    const sumRows = (rows: number[]) => { let t = 0; for (const r of Array.from(new Set(rows))) t += rowC(r); return t; };
    for (const l of m.links) l.cmp = sumRows(l.rows);
    if (m.mode === "balance") {
        let I = 0, C = 0;
        for (const nd of m.nodes) {
            if (nd.kind === "income" || nd.kind === "cost") { nd.cmp = sumRows(nd.rows); if (nd.kind === "income") I += nd.cmp; else C += nd.cmp; }
        }
        for (const nd of m.nodes) {
            if (nd.kind === "total") nd.cmp = Math.max(I, C);
            else if (nd.kind === "result") nd.cmp = Math.max(0, I - C);
            else if (nd.kind === "loss") nd.cmp = Math.max(0, C - I);
        }
        for (const l of m.links) {
            const s = m.byKey.get(l.s), t = m.byKey.get(l.t);
            if (t.kind === "result") l.cmp = Math.max(0, I - C);
            else if (s.kind === "loss") l.cmp = Math.max(0, C - I);
        }
        return;
    }
    if (m.mode === "stages") { for (const nd of m.nodes) nd.cmp = sumRows(nd.rows); return; }
    const inC = new Map<string, number>(), outC = new Map<string, number>();
    for (const l of m.links) { outC.set(l.s, (outC.get(l.s) || 0) + l.cmp); inC.set(l.t, (inC.get(l.t) || 0) + l.cmp); }
    for (const nd of m.nodes) nd.cmp = Math.max(inC.get(nd.key) || 0, outC.get(nd.key) || 0);
}
