"use strict";

/*
 * Migración (SPEC §4): Entity + Period + State → primer estado contra último de cada entidad dentro del periodo filtrado.
 *
 * Se reduce a dos etapas sobre filas reales para que el resto del visual (modelo, agrupar, colores, Comparison, selección)
 * sea el mismo que en el modo etapas: cada entidad queda representada por UNA fila (su primera fila en el periodo), con
 * etapa 0 = estado inicial y etapa 1 = estado final; las demás filas valen nulo y no se cuentan. Después, cada nodo y cinta
 * amplía sus filas a todas las de sus entidades (la selección filtra la entidad entera, no un mes suelto).
 *
 *  - Entidad que aparece después del primer periodo del filtro: entra desde «New». La que no llega al último: sale a «Lost».
 *    Así el total inicial (incluido New) y el final (incluido Lost) cuadran: cada entidad cuenta una vez a cada lado.
 *  - Tamaño: la medida de Value en la fila representativa (con «Count» de la entidad, cada entidad vale 1).
 *  - Orden de periodos: fechas y números por su valor; texto con orden natural (2025-02 < 2025-10, «P2» < «P10»).
 *  - Dos estados en el mismo periodo para una entidad: vale la primera fila (orden del modelo) y se cuenta.
 */

export interface MigrIn {
    n: number;
    entity: (i: number) => string | null;
    period: (i: number) => unknown;
    state: (i: number) => string | null;
}

export interface MigrOut {
    /** Fila representativa → [estado inicial | null si New, estado final | null si Lost]. */
    rep: Map<number, [string | null, string | null]>;
    /** Fila representativa → todas las filas de su entidad. */
    rowsOf: Map<number, number[]>;
    /** Fila representativa → fila del último periodo (identidad del nodo final). */
    lastRow: Map<number, number>;
    /** Una fila del primer y del último periodo (para el nombre de las columnas); -1 si no hay. */
    firstPeriodRow: number;
    lastPeriodRow: number;
    entities: number;
    periods: number;
    /** Entidades con dos estados distintos en un mismo periodo. */
    dup: number;
}

const coll = typeof Intl !== "undefined" ? new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }) : null;

function periodKey(v: unknown): number | string | null {
    if (v === null || v === undefined || v === "") return null;
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v.getTime();
    if (typeof v === "number") return isFinite(v) ? v : null;
    return String(v);
}

function cmpKey(a: number | string, b: number | string): number {
    if (typeof a === "number" && typeof b === "number") return a - b;
    if (typeof a === "number") return -1; // números antes que texto (no debería mezclarse)
    if (typeof b === "number") return 1;
    return coll ? coll.compare(a, b) : (a < b ? -1 : a > b ? 1 : 0);
}

export function migrate(inp: MigrIn): MigrOut {
    // Rango de cada periodo (orden total y estable).
    const keys: (number | string | null)[] = new Array(inp.n);
    const distinct = new Map<number | string, number>();
    for (let i = 0; i < inp.n; i++) {
        const k = periodKey(inp.period(i));
        keys[i] = k;
        if (k !== null && !distinct.has(k)) distinct.set(k, 0);
    }
    const sorted = Array.from(distinct.keys()).sort(cmpKey);
    sorted.forEach((k, r) => distinct.set(k, r));
    const P0 = 0, P1 = sorted.length - 1;

    type Ent = { first: number; fRank: number; last: number; lRank: number; rows: number[]; dup: boolean };
    const ents = new Map<string, Ent>();
    let firstPeriodRow = -1, lastPeriodRow = -1;
    for (let i = 0; i < inp.n; i++) {
        const k = keys[i];
        const e = inp.entity(i), st = inp.state(i);
        if (k === null || e === null || st === null) continue;
        const r = distinct.get(k);
        if (r === P0 && firstPeriodRow < 0) firstPeriodRow = i;
        if (r === P1 && lastPeriodRow < 0) lastPeriodRow = i;
        const x = ents.get(e);
        if (!x) { ents.set(e, { first: i, fRank: r, last: i, lRank: r, rows: [i], dup: false }); continue; }
        x.rows.push(i);
        if (r < x.fRank) { x.first = i; x.fRank = r; }
        else if (r === x.fRank && inp.state(x.first) !== st) x.dup = true;
        if (r > x.lRank) { x.last = i; x.lRank = r; }
        else if (r === x.lRank && inp.state(x.last) !== st) x.dup = true;
    }

    const rep = new Map<number, [string | null, string | null]>();
    const rowsOf = new Map<number, number[]>();
    const lastRow = new Map<number, number>();
    let dup = 0;
    ents.forEach(x => {
        const a = x.fRank === P0 ? inp.state(x.first) : null;
        const z = x.lRank === P1 ? inp.state(x.last) : null;
        rep.set(x.first, [a, z]);
        rowsOf.set(x.first, x.rows);
        lastRow.set(x.first, x.last);
        if (x.dup) dup++;
    });
    return { rep, rowsOf, lastRow, firstPeriodRow, lastPeriodRow, entities: ents.size, periods: sorted.length, dup };
}
