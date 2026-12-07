"use strict";

/*
 * Disposición propia del Sankey (SPEC §2–§3). No es d3-sankey: su relajación iterativa mueve los nodos al filtrar, que es
 * la queja nº 1 de los Sankey del marketplace. Aquí todo es determinista:
 *
 *  - Columnas por etapa (o profundidad). Una cinta que salta etapas pasa por nodos ficticios, uno por columna intermedia:
 *    ocupan su alto en esa columna (la cinta no pisa nodos) y son la base del futuro bundling (NET05) y de SANK02.
 *  - Orden: Data model (primera fila), Name, Value o Minimize crossings (baricentro en barridos alternos, desempate estable
 *    por la posición anterior). En los órdenes fijos, los ficticios van al pie de su columna.
 *  - UNA sola escala k = min_columna((alto − huecos) / Σ valores), común a todas las columnas, sin +1 ni mínimos: el grosor
 *    de cada cinta es exactamente valor × k. Los retornos (ciclos y A→A) van en carriles bajo el diagrama y entran en k.
 *  - Cintas como trayectos cúbicos con grosor exacto en los extremos (bordes verticales en nodo de origen y destino).
 */

export interface LNodeIn { key: string; col: number; size: number; first: number; name: string; }
export interface LLinkIn { key: string; s: string; t: string; value: number; back: boolean; self: boolean; }

export interface Rect { x: number; y: number; w: number; h: number; }

export interface LNode extends Rect { key: string; col: number; dummy: boolean; }

/** Parada de una cinta: borde (x) y parte alta de la banda (y); el grosor es el de la cinta. */
export interface Stop { x: number; y: number; }

export interface LLink {
    key: string;
    th: number;
    /** Cinta hacia delante: paradas desde el borde derecho del origen hasta el borde izquierdo del destino. */
    stops: Stop[];
    /** Retorno (ciclo o A→A): salida por la derecha del origen, carril bajo el diagrama, entrada por la izquierda del destino. */
    back: { x0: number; y0: number; x1: number; y1: number; lane: number } | null;
}

export interface LayoutOpts {
    order: string;
    nodeW: number;
    gap: number;
    lanePad: number;
}

export interface LayoutOut {
    k: number;
    nodes: Map<string, LNode>;
    links: LLink[];
    colX: number[];
    /** Borde inferior de los carriles de retorno (para el alto real). */
    bottom: number;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

interface Slot { key: string; col: number; size: number; dummy: boolean; ord: number; name: string; first: number; }
interface Seg { a: string; b: string; v: number; link: string; }

export function layout(nodesIn: LNodeIn[], linksIn: LLinkIn[], area: Rect, o: LayoutOpts): LayoutOut {
    const ncol = Math.max(1, ...nodesIn.map(n => n.col + 1));
    const cols: Slot[][] = Array.from({ length: ncol }, () => []);
    const slot = new Map<string, Slot>();
    for (const n of nodesIn) {
        const s: Slot = { key: n.key, col: n.col, size: n.size, dummy: false, ord: 0, name: n.name, first: n.first };
        cols[n.col].push(s); slot.set(n.key, s);
    }
    // Cadenas de segmentos (con ficticios) por cinta hacia delante.
    const chains = new Map<string, string[]>();
    const segs: Seg[] = [];
    let backTotal = 0, nBack = 0;
    for (const l of linksIn) {
        if (l.back || l.self) { backTotal += l.value; nBack++; continue; }
        const a = slot.get(l.s), b = slot.get(l.t);
        if (!a || !b) continue;
        const chain = [a.key];
        for (let c = a.col + 1; c < b.col; c++) {
            const dk = "\u0003" + l.key + "\u0003" + c;
            const d: Slot = { key: dk, col: c, size: l.value, dummy: true, ord: 0, name: "", first: a.first };
            cols[c].push(d); slot.set(dk, d); chain.push(dk);
        }
        chain.push(b.key);
        chains.set(l.key, chain);
        for (let i = 1; i < chain.length; i++) segs.push({ a: chain[i - 1], b: chain[i], v: l.value, link: l.key });
    }

    // ── Orden ──
    const real = (s: Slot) => !s.dummy;
    const sortFixed = (list: Slot[]) => {
        const r = list.filter(real), d = list.filter(x => x.dummy);
        if (o.order === "name") r.sort((x, y) => cmp(x.name, y.name) || cmp(x.key, y.key));
        else if (o.order === "value") r.sort((x, y) => y.size - x.size || cmp(x.name, y.name) || cmp(x.key, y.key));
        else r.sort((x, y) => x.first - y.first || cmp(x.key, y.key));
        d.sort((x, y) => x.first - y.first || cmp(x.key, y.key));
        return r.concat(d);
    };
    for (let c = 0; c < ncol; c++) { cols[c] = sortFixed(cols[c]); cols[c].forEach((s, i) => { s.ord = i; }); }

    if (o.order === "crossings" && ncol > 1) {
        const inc = new Map<string, Seg[]>(), outg = new Map<string, Seg[]>();
        for (const sg of segs) {
            (inc.get(sg.b) || inc.set(sg.b, []).get(sg.b)).push(sg);
            (outg.get(sg.a) || outg.set(sg.a, []).get(sg.a)).push(sg);
        }
        // El primer orden (Data model) es la base del desempate: mismo resultado con los mismos datos.
        const sweep = (c: number, from: Map<string, Seg[]>, end: "a" | "b") => {
            const bary = new Map<string, number>();
            for (const s of cols[c]) {
                const list = from.get(s.key) || [];
                let w = 0, t = 0;
                for (const sg of list) { const nb = slot.get(sg[end]); t += sg.v * nb.ord; w += sg.v; }
                bary.set(s.key, w > 0 ? t / w : s.ord);
            }
            cols[c].sort((x, y) => (bary.get(x.key) - bary.get(y.key)) || (x.ord - y.ord));
            cols[c].forEach((s, i) => { s.ord = i; });
        };
        for (let it = 0; it < 6; it++) {
            for (let c = 1; c < ncol; c++) sweep(c, inc, "a");
            for (let c = ncol - 2; c >= 0; c--) sweep(c, outg, "b");
        }
    }

    // ── Escala única ──
    const gapOf = (n: number) => n > 1 ? Math.min(o.gap, (area.h * 0.4) / (n - 1)) : 0;
    let k = Infinity;
    for (const list of cols) {
        if (!list.length) continue;
        const sum = list.reduce((t, s) => t + s.size, 0) + backTotal;
        const room = area.h - gapOf(list.length) * (list.length - 1) - (nBack ? o.lanePad * (nBack + 1) : 0);
        if (sum > 0) k = Math.min(k, Math.max(0, room) / sum);
    }
    if (!isFinite(k)) k = 0;

    // ── Posiciones ──
    const colX: number[] = [];
    const span = Math.max(0, area.w - o.nodeW);
    for (let c = 0; c < ncol; c++) colX.push(area.x + (ncol === 1 ? span / 2 : (span * c) / (ncol - 1)));
    const nodes = new Map<string, LNode>();
    const backRoom = nBack ? backTotal * k + o.lanePad * (nBack + 1) : 0;
    const usable = area.h - backRoom;
    for (let c = 0; c < ncol; c++) {
        const list = cols[c];
        const g = gapOf(list.length);
        const tot = list.reduce((t, s) => t + s.size * k, 0) + g * Math.max(0, list.length - 1);
        let y = area.y + Math.max(0, (usable - tot) / 2);
        for (const s of list) {
            const h = s.size * k;
            nodes.set(s.key, { key: s.key, col: c, dummy: s.dummy, x: colX[c], y, w: o.nodeW, h });
            y += h + g;
        }
    }

    // ── Apilado de cintas en cada nodo ──
    const cy = (key: string) => { const n = nodes.get(key); return n ? n.y + n.h / 2 : 0; };
    const outAt = new Map<string, { link: string; seg: Seg | null; other: string; v: number; back: boolean }[]>();
    const inAt = new Map<string, { link: string; seg: Seg | null; other: string; v: number; back: boolean }[]>();
    const push = (m: typeof outAt, k2: string, e: { link: string; seg: Seg | null; other: string; v: number; back: boolean }) => {
        const a = m.get(k2); if (a) a.push(e); else m.set(k2, [e]);
    };
    for (const sg of segs) {
        push(outAt, sg.a, { link: sg.link, seg: sg, other: sg.b, v: sg.v, back: false });
        push(inAt, sg.b, { link: sg.link, seg: sg, other: sg.a, v: sg.v, back: false });
    }
    for (const l of linksIn) {
        if (!(l.back || l.self) || !nodes.has(l.s) || !nodes.has(l.t)) continue;
        push(outAt, l.s, { link: l.key, seg: null, other: l.t, v: l.value, back: true });
        push(inAt, l.t, { link: l.key, seg: null, other: l.s, v: l.value, back: true });
    }
    const outY = new Map<string, number>(), inY = new Map<string, number>(); // clave link|nodo → y alta
    const stack = (m: typeof outAt, dest: Map<string, number>) => {
        m.forEach((list, nk) => {
            const n = nodes.get(nk);
            list.sort((x, y) => (Number(x.back) - Number(y.back)) || (cy(x.other) - cy(y.other)) || cmp(x.link, y.link));
            let y = n.y;
            for (const e of list) { dest.set(e.link + "|" + nk, y); y += e.v * k; }
        });
    };
    stack(outAt, outY); stack(inAt, inY);

    const links: LLink[] = [];
    let lane = area.y + usable + o.lanePad;
    for (const l of linksIn) {
        const th = l.value * k;
        if (l.back || l.self) {
            const s = nodes.get(l.s), t = nodes.get(l.t);
            if (!s || !t) continue;
            links.push({ key: l.key, th, stops: [], back: { x0: s.x + s.w, y0: outY.get(l.key + "|" + l.s), x1: t.x, y1: inY.get(l.key + "|" + l.t), lane } });
            lane += th + o.lanePad;
            continue;
        }
        const chain = chains.get(l.key);
        if (!chain) continue;
        const stops: Stop[] = [];
        for (let i = 0; i < chain.length; i++) {
            const n = nodes.get(chain[i]);
            if (i === 0) { stops.push({ x: n.x + n.w, y: outY.get(l.key + "|" + n.key) }); continue; }
            if (i === chain.length - 1) { stops.push({ x: n.x, y: inY.get(l.key + "|" + n.key) }); continue; }
            stops.push({ x: n.x, y: n.y }); stops.push({ x: n.x + n.w, y: n.y });
        }
        links.push({ key: l.key, th, stops, back: null });
    }
    return { k, nodes, links, colX, bottom: lane };
}

/** Trayecto relleno de una cinta hacia delante: borde alto en ida, borde bajo en vuelta, curvas cúbicas entre columnas. */
export function ribbonPath(stops: Stop[], th: number, curv: number, frac = 1): string {
    if (stops.length < 2) return "";
    const t = th * frac;
    const f = (v: number) => v.toFixed(2);
    const seg = (a: Stop, b: Stop, dy: number): string => {
        if (Math.abs(b.x - a.x) < 0.01) return ` L${f(b.x)},${f(b.y + dy)}`;
        // Tramo recto a través de un nodo ficticio (misma altura): línea; si no, cúbica con la curvatura del panel.
        if (Math.abs(b.y - a.y) < 0.01 && b.x - a.x < 40 && b.x > a.x) return ` L${f(b.x)},${f(b.y + dy)}`;
        const dx = (b.x - a.x) * curv;
        return ` C${f(a.x + dx)},${f(a.y + dy)} ${f(b.x - dx)},${f(b.y + dy)} ${f(b.x)},${f(b.y + dy)}`;
    };
    let d = `M${f(stops[0].x)},${f(stops[0].y)}`;
    for (let i = 1; i < stops.length; i++) d += seg(stops[i - 1], stops[i], 0);
    d += ` L${f(stops[stops.length - 1].x)},${f(stops[stops.length - 1].y + t)}`;
    for (let i = stops.length - 1; i > 0; i--) {
        const a = stops[i], b = stops[i - 1];
        if (Math.abs(b.x - a.x) < 0.01 || (Math.abs(b.y - a.y) < 0.01 && a.x - b.x < 40 && a.x > b.x)) { d += ` L${f(b.x)},${f(b.y + t)}`; continue; }
        const dx = (a.x - b.x) * curv;
        d += ` C${f(a.x - dx)},${f(a.y + t)} ${f(b.x + dx)},${f(b.y + t)} ${f(b.x)},${f(b.y + t)}`;
    }
    return d + " Z";
}

/**
 * Retorno como trazo de grosor exacto: sale por la derecha del origen, baja a su carril, vuelve hacia la izquierda y sube
 * a la entrada del destino. Se dibuja con stroke-width = grosor (las curvas de 180° no se pueden rellenar sin cruzarse).
 */
export function backPath(b: { x0: number; y0: number; x1: number; y1: number; lane: number }, th: number, frac = 1): { d: string; w: number } {
    const t = th * frac;
    const y0 = b.y0 + t / 2, y1 = b.y1 + t / 2, yl = b.lane + t / 2;
    // Radio acotado: el retorno baja pegado al nodo (no un círculo enorme) y nunca menor que medio grosor.
    const rad = (dy: number) => Math.max(Math.min(t / 2 + 6, dy / 2), Math.min(28 + t / 2, dy / 2));
    const r0 = rad(yl - y0), r1 = rad(yl - y1);
    const f = (v: number) => v.toFixed(2);
    const d = `M${f(b.x0)},${f(y0)} Q${f(b.x0 + r0)},${f(y0)} ${f(b.x0 + r0)},${f(y0 + r0)} L${f(b.x0 + r0)},${f(yl - r0)} Q${f(b.x0 + r0)},${f(yl)} ${f(b.x0)},${f(yl)}` +
        ` L${f(b.x1)},${f(yl)} Q${f(b.x1 - r1)},${f(yl)} ${f(b.x1 - r1)},${f(yl - r1)} L${f(b.x1 - r1)},${f(y1 + r1)} Q${f(b.x1 - r1)},${f(y1)} ${f(b.x1)},${f(y1)}`;
    return { d, w: t };
}
