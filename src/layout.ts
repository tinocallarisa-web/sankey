"use strict";

/*
 * Disposición propia del Sankey (SPEC §2–§3). No es d3-sankey: su relajación iterativa mueve los nodos al filtrar, que es
 * la queja nº 1 de los Sankey del marketplace. Aquí todo es determinista:
 *
 *  - Columnas por etapa (o profundidad). Una cinta que salta etapas pasa por nodos ficticios, uno por columna intermedia:
 *    ocupan su alto en esa columna (la cinta no pisa nodos).
 *  - Flow bundling (NET05, *Skipped stages*): los ficticios de una columna se juntan en un solo haz, sin huecos entre ellos y
 *    en orden de procedencia (las cintas del haz van paralelas y no se cruzan dentro); al llegar a su destino se abren. El
 *    volumen no cambia: cada cinta conserva valor × k; solo desaparecen los huecos entre ficticios.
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
    /**
     * Retorno (ciclo o A→A): salida por la derecha del origen, carril por encima o por debajo del diagrama (el lado que
     * menos nodos cruza), entrada por la izquierda del destino.
     */
    back: BackGeom | null;
}

export interface BackGeom { x0: number; y0: number; x1: number; y1: number; lane: number; up: boolean; }

export interface LayoutOpts {
    order: string;
    /** Orden guardado (Lock layout / Custom): claves de nodo en orden. Los que no están van detrás, por Data model. */
    saved?: string[] | null;
    nodeW: number;
    gap: number;
    lanePad: number;
    /** Escala fija (small multiples con escala común): nunca mayor que la que cabe en este área. */
    k?: number;
    /** Flow bundling: "skipped" junta los ficticios de cada columna en un haz. */
    bundle?: string;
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
    // Vecinos de cada ficticio en su cadena (para ordenar el haz por procedencia).
    const prevOf = new Map<string, string>(), nextOf = new Map<string, string>(), endOf = new Map<string, string>();
    const segs: Seg[] = [];
    let backTotal = 0;
    for (const l of linksIn) {
        if (l.back || l.self) { backTotal += l.value; continue; }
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
        for (let i = 1; i < chain.length - 1; i++) { prevOf.set(chain[i], chain[i - 1]); nextOf.set(chain[i], chain[i + 1]); endOf.set(chain[i], b.key); }
        for (let i = 1; i < chain.length; i++) segs.push({ a: chain[i - 1], b: chain[i], v: l.value, link: l.key });
    }

    // ── Orden ──
    const real = (s: Slot) => !s.dummy;
    const savedIx = o.saved && o.saved.length ? new Map(o.saved.map((k, i) => [k, i] as [string, number])) : null;
    const sortFixed = (list: Slot[]) => {
        const r = list.filter(real), d = list.filter(x => x.dummy);
        if (savedIx) {
            const ix = (x: Slot) => savedIx.has(x.key) ? savedIx.get(x.key) : Infinity;
            r.sort((x, y) => {
                const a = ix(x), b = ix(y);
                if (a !== b) return a < b ? -1 : 1;
                return a === Infinity ? x.first - y.first || cmp(x.key, y.key) : 0;
            });
        } else if (o.order === "name") r.sort((x, y) => cmp(x.name, y.name) || cmp(x.key, y.key));
        else if (o.order === "value") r.sort((x, y) => y.size - x.size || cmp(x.name, y.name) || cmp(x.key, y.key));
        else r.sort((x, y) => x.first - y.first || cmp(x.key, y.key));
        d.sort((x, y) => x.first - y.first || cmp(x.key, y.key));
        return r.concat(d);
    };
    for (let c = 0; c < ncol; c++) { cols[c] = sortFixed(cols[c]); cols[c].forEach((s, i) => { s.ord = i; }); }

    if (o.order === "crossings" && !savedIx && ncol > 1) {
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

    // ── Flow bundling: un haz por columna, en el sitio medio de sus ficticios, ordenado por procedencia ──
    const bundled = o.bundle === "skipped";
    if (bundled) {
        const rank = (key: string) => { const sl = slot.get(key); return sl.ord / Math.max(1, cols[sl.col].length - 1); };
        for (let c = 1; c < ncol - 1; c++) {
            const list = cols[c];
            const dums = list.filter(x => x.dummy);
            if (dums.length < 2) continue;
            const reals = list.filter(real);
            // Posición del haz entre los nodos reales: media (por volumen) de cuántos reales tenía cada ficticio encima.
            let w = 0, t = 0;
            for (const d of dums) { t += d.size * reals.filter(r => r.ord < d.ord).length; w += d.size; }
            const at = w > 0 ? Math.round(t / w) : reals.length;
            // Dentro del haz: por la altura relativa de quien la trae (columna anterior, ya ordenada), luego por la del
            // siguiente tramo y la del destino final; desempate estable.
            dums.sort((x, y) => (rank(prevOf.get(x.key)) - rank(prevOf.get(y.key))) || (rank(nextOf.get(x.key)) - rank(nextOf.get(y.key))) ||
                (rank(endOf.get(x.key)) - rank(endOf.get(y.key))) || (x.ord - y.ord));
            cols[c] = reals.slice(0, at).concat(dums, reals.slice(at));
            cols[c].forEach((sl, i) => { sl.ord = i; });
        }
    }
    // Huecos de una columna: entre ficticios del mismo haz no hay.
    const joined = (list: Slot[], i: number) => bundled && i > 0 && list[i].dummy && list[i - 1].dummy;
    const nGaps = (list: Slot[]) => list.reduce((t, _s, i) => t + (i > 0 && !joined(list, i) ? 1 : 0), 0);

    // ── Lado de cada retorno: el que tenga menos masa entre el nodo y el borde, sumando origen y destino ──
    // (los tramos verticales del retorno pasan junto a esos nodos y cruzan sus cintas). Empate: abajo.
    const up = new Map<string, boolean>();
    let upTotal = 0, nUp = 0, downTotal = 0, nDown = 0;
    {
        const massAbove = (key: string) => { const sl = slot.get(key); return cols[sl.col].filter(x => x.ord < sl.ord).reduce((t, x) => t + x.size, 0); };
        const massBelow = (key: string) => { const sl = slot.get(key); return cols[sl.col].filter(x => x.ord > sl.ord).reduce((t, x) => t + x.size, 0); };
        for (const l of linksIn) {
            if (!(l.back || l.self) || !slot.has(l.s) || !slot.has(l.t)) continue;
            const isUp = massAbove(l.s) + massAbove(l.t) < massBelow(l.s) + massBelow(l.t);
            up.set(l.key, isUp);
            if (isUp) { upTotal += l.value; nUp++; } else { downTotal += l.value; nDown++; }
        }
    }

    // ── Escala única ──
    const gapOf = (n: number) => n > 0 ? Math.min(o.gap, (area.h * 0.4) / n) : 0;
    let k = Infinity;
    for (const list of cols) {
        if (!list.length) continue;
        const sum = list.reduce((t, s) => t + s.size, 0) + backTotal;
        const ng = nGaps(list);
        const room = area.h - gapOf(ng) * ng - (nUp ? o.lanePad * (nUp + 1) : 0) - (nDown ? o.lanePad * (nDown + 1) : 0);
        if (sum > 0) k = Math.min(k, Math.max(0, room) / sum);
    }
    if (!isFinite(k)) k = 0;
    if (o.k !== undefined && o.k > 0) k = Math.min(k, o.k);

    // ── Posiciones ──
    const colX: number[] = [];
    const span = Math.max(0, area.w - o.nodeW);
    for (let c = 0; c < ncol; c++) colX.push(area.x + (ncol === 1 ? span / 2 : (span * c) / (ncol - 1)));
    const nodes = new Map<string, LNode>();
    const upRoom = nUp ? upTotal * k + o.lanePad * (nUp + 1) : 0;
    const downRoom = nDown ? downTotal * k + o.lanePad * (nDown + 1) : 0;
    const usable = area.h - upRoom - downRoom;
    const top0 = area.y + upRoom;
    for (let c = 0; c < ncol; c++) {
        const list = cols[c];
        const ng = nGaps(list);
        const g = gapOf(ng);
        const tot = list.reduce((t, s) => t + s.size * k, 0) + g * ng;
        // Con escala fija (small multiples) arriba: los paneles se comparan desde la misma línea.
        let y = top0 + (o.k !== undefined && o.k > 0 ? 0 : Math.max(0, (usable - tot) / 2));
        list.forEach((s, i) => {
            if (i > 0) y += joined(list, i) ? 0 : g;
            const h = s.size * k;
            nodes.set(s.key, { key: s.key, col: c, dummy: s.dummy, x: colX[c], y, w: o.nodeW, h });
            y += h;
        });
    }

    // ── Apilado de cintas en cada nodo ──
    const cy = (key: string) => { const n = nodes.get(key); return n ? n.y + n.h / 2 : 0; };
    // back: −1 retorno por arriba (sale por la parte alta del nodo), 0 cinta hacia delante, 1 retorno por abajo.
    type End = { link: string; seg: Seg | null; other: string; v: number; back: number };
    const outAt = new Map<string, End[]>();
    const inAt = new Map<string, End[]>();
    const push = (m: typeof outAt, k2: string, e: End) => {
        const a = m.get(k2); if (a) a.push(e); else m.set(k2, [e]);
    };
    for (const sg of segs) {
        push(outAt, sg.a, { link: sg.link, seg: sg, other: sg.b, v: sg.v, back: 0 });
        push(inAt, sg.b, { link: sg.link, seg: sg, other: sg.a, v: sg.v, back: 0 });
    }
    for (const l of linksIn) {
        if (!(l.back || l.self) || !nodes.has(l.s) || !nodes.has(l.t)) continue;
        const b = up.get(l.key) ? -1 : 1;
        push(outAt, l.s, { link: l.key, seg: null, other: l.t, v: l.value, back: b });
        push(inAt, l.t, { link: l.key, seg: null, other: l.s, v: l.value, back: b });
    }
    const outY = new Map<string, number>(), inY = new Map<string, number>(); // clave link|nodo → y alta
    const stack = (m: typeof outAt, dest: Map<string, number>) => {
        m.forEach((list, nk) => {
            const n = nodes.get(nk);
            list.sort((x, y) => (x.back - y.back) || (cy(x.other) - cy(y.other)) || cmp(x.link, y.link));
            let y = n.y;
            for (const e of list) { dest.set(e.link + "|" + nk, y); y += e.v * k; }
        });
    };
    stack(outAt, outY); stack(inAt, inY);

    const links: LLink[] = [];
    // Carriles de abajo: del diagrama hacia fuera. De arriba: del borde hacia el diagrama, el primero el más externo.
    let laneDown = top0 + usable + o.lanePad;
    let laneUp = area.y + o.lanePad;
    for (const l of linksIn) {
        const th = l.value * k;
        if (l.back || l.self) {
            const s = nodes.get(l.s), t = nodes.get(l.t);
            if (!s || !t) continue;
            const isUp = !!up.get(l.key);
            const lane = isUp ? laneUp : laneDown;
            links.push({ key: l.key, th, stops: [], back: { x0: s.x + s.w, y0: outY.get(l.key + "|" + l.s), x1: t.x, y1: inY.get(l.key + "|" + l.t), lane, up: isUp } });
            if (isUp) laneUp += th + o.lanePad; else laneDown += th + o.lanePad;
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
    return { k, nodes, links, colX, bottom: laneDown };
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
 * Retorno como trazo de grosor exacto: sale por la derecha del origen, va a su carril (abajo o arriba), vuelve hacia la
 * izquierda y entra por la izquierda del destino. Se dibuja con stroke-width = grosor (las curvas de 180° no se pueden
 * rellenar sin cruzarse).
 */
export function backPath(b: BackGeom, th: number, frac = 1): { d: string; w: number } {
    const t = th * frac;
    const y0 = b.y0 + t / 2, y1 = b.y1 + t / 2, yl = b.lane + t / 2;
    const s = b.up ? -1 : 1;
    // Radio acotado: el retorno va pegado al nodo (no un círculo enorme) y nunca menor que medio grosor.
    const rad = (dy: number) => Math.max(Math.min(t / 2 + 6, dy / 2), Math.min(28 + t / 2, dy / 2));
    const r0 = rad(Math.abs(yl - y0)), r1 = rad(Math.abs(yl - y1));
    const f = (v: number) => v.toFixed(2);
    const d = `M${f(b.x0)},${f(y0)} Q${f(b.x0 + r0)},${f(y0)} ${f(b.x0 + r0)},${f(y0 + s * r0)} L${f(b.x0 + r0)},${f(yl - s * r0)} Q${f(b.x0 + r0)},${f(yl)} ${f(b.x0)},${f(yl)}` +
        ` L${f(b.x1)},${f(yl)} Q${f(b.x1 - r1)},${f(yl)} ${f(b.x1 - r1)},${f(yl - s * r1)} L${f(b.x1 - r1)},${f(y1 + s * r1)} Q${f(b.x1 - r1)},${f(y1)} ${f(b.x1)},${f(y1)}`;
    return { d, w: t };
}
