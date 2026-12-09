"use strict";

/*
 * «What explains the change» (Pro, SPEC §7, redefinido el 09-12 sobre flujos): las cintas que más explican el cambio
 * contra la comparación, como un puente que cuadra: comparación + flujos principales + resto = valor actual.
 *
 *  - Pares: un flujo es Source → Target (la cinta).
 *  - Etapas: un flujo es el recorrido completo de la fila (Horeca → Barcelona → Online). Las cintas de etapas seguidas se
 *    solapan (la misma fila pasa por varias), así que sumarlas contaría el cambio varias veces; los recorridos no.
 *
 * Mismas reglas que el dibujo: negativos fuera (en las dos medidas), el cero cuenta como cero. Un flujo que solo está en
 * la comparación entra como perdido («lost»): explica el cambio aunque no se dibuje.
 */

export interface FlowKey { key: string; name: string; link?: string; }

export interface ExplainItem {
    key: string;
    name: string;
    /** Clave de la cinta en el dibujo (pares), para resaltarla al pasar el ratón. */
    link?: string;
    v: number;
    c: number;
    d: number;
}

export interface Explain {
    total: number;
    cmpTotal: number;
    items: ExplainItem[];
    /** Cambio del resto de flujos: total − cmpTotal − Σ items. */
    other: number;
    otherN: number;
}

const pos = (x: number | null): number => (x !== null && isFinite(x) && x > 0 ? x : 0);

export function explainChange(n: number, value: (i: number) => number | null, cmp: (i: number) => number | null,
                              flowOf: (i: number) => FlowKey | null, top: number): Explain {
    const by = new Map<string, ExplainItem>();
    let total = 0, cmpTotal = 0;
    for (let i = 0; i < n; i++) {
        const v = pos(value(i)), c = pos(cmp(i));
        if (v === 0 && c === 0) continue;
        const f = flowOf(i);
        if (!f) continue;
        let it = by.get(f.key);
        if (!it) { it = { key: f.key, name: f.name, link: f.link, v: 0, c: 0, d: 0 }; by.set(f.key, it); }
        it.v += v; it.c += c;
        total += v; cmpTotal += c;
    }
    const all = Array.from(by.values());
    for (const it of all) it.d = it.v - it.c;
    const eps = 1e-9 * Math.max(Math.abs(total), Math.abs(cmpTotal), 1);
    const moved = all.filter(it => Math.abs(it.d) > eps)
        .sort((a, b) => Math.abs(b.d) - Math.abs(a.d) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const items = moved.slice(0, Math.max(0, top));
    const shown = items.reduce((s, it) => s + it.d, 0);
    return { total, cmpTotal, items, other: total - cmpTotal - shown, otherN: moved.length - items.length };
}
