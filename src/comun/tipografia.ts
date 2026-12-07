/*
 * Tipografía y formato de números, común a todos los visuales de TCViz.
 *
 * FUENTE ÚNICA: C:\tcviz\utillaje\comun\tipografia.ts (la tabla de tamaños, también en tipografia.json, que lee el
 * auditor). Cada repo lleva una copia idéntica en src/comun/, puesta por utillaje/sincronizar_comun.py
 * (--pieza tipografia.ts la primera vez). No se edita en el repo del visual: auditar-envio.py falla si la copia
 * no coincide con la fuente. Necesita powerbi-visuals-utils-formattingutils en el package.json del visual.
 *
 * Por qué (27-11-2026, norma de Tino): «si ponemos un label de un tamaño y fuente tiene que ser igual en nuestros
 * visuales». La auditoría de ese día (utillaje/notas/auditoria-fuentes-formato-2026-11-27.md) encontró 28 de 28
 * visuales pintando el tamaño del panel en px (los nativos usan pt), ocho cadenas de fuente sin wf_segoe-ui y seis
 * visuales formateando números con toFixed o sin la cultura del informe.
 *
 * Reglas de la cartera que esto fija:
 *  - El tamaño del panel se guarda y se muestra en pt, como en los nativos; al pintar se pasa a px con ptToPx().
 *    La conversión va ANTES de fz()/fsz() y de minText, que siguen en px.
 *  - Fuente por defecto: FONT_STACK (y sus pesos). El valor del FontPicker se pasa por fontStack().
 *  - Tamaños por defecto por tipo de texto: TEXT_DEFAULTS (pt), los mismos en toda la colección.
 *  - Números: siempre formatterFor(), que usa valueFormatter con la cultura del host y el formatString de la medida.
 *    Nada de toFixed + "K"/"M"/"%", ni toLocaleString("en-US"|undefined), ni valueFormatter sin cultureSelector.
 *
 * Uso:
 *   import { FONT_STACK, fontStack, ptToPx, TEXT_DEFAULTS, formatterFor, cssFont } from "./comun/tipografia";
 *   legendSize = new formattingSettings.NumUpDown({ name: "fontSize", value: TEXT_DEFAULTS.legend, ... });  // pt
 *   text.attr("font-size", ptToPx(s.legend.fontSize.value)).attr("font-family", fontStack(s.legend.fontFamily.value));
 *   ctx.font = cssFont(s.labels.fontSize.value, s.labels.fontFamily.value, "600");
 *   const f = formatterFor(this.host, column.format, displayUnits, { precision: 1 });  label = f.format(v);
 */
import { valueFormatter } from "powerbi-visuals-utils-formattingutils";

export const TIPOGRAFIA_VERSION = "1.0.0";

// ── Fuentes ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Las mismas cadenas que usan los nativos de Power BI: Segoe UI instalada y, si no (servicio, Mac), la web font
// wf_segoe-ui_* que carga Power BI; después helvetica/arial.
export const FONT_STACK = "'Segoe UI', wf_segoe-ui_normal, helvetica, arial, sans-serif";
export const FONT_STACK_SEMIBOLD = "'Segoe UI Semibold', wf_segoe-ui_semibold, helvetica, arial, sans-serif";
export const FONT_STACK_BOLD = "'Segoe UI Bold', wf_segoe-ui_bold, helvetica, arial, sans-serif";
export const FONT_STACK_LIGHT = "'Segoe UI Light', wf_segoe-ui_light, helvetica, arial, sans-serif";
export const FONT_STACK_SEMILIGHT = "'Segoe UI Semilight', wf_segoe-ui_semilight, helvetica, arial, sans-serif";

/** Cadenas por peso, para los textos que no tienen negrita configurable (cabeceras, títulos de small multiples). */
export const FONT_STACKS = {
    normal: FONT_STACK,
    semibold: FONT_STACK_SEMIBOLD,
    bold: FONT_STACK_BOLD,
    light: FONT_STACK_LIGHT,
    semilight: FONT_STACK_SEMILIGHT
} as const;
export type FontWeightName = keyof typeof FONT_STACKS;

/**
 * Cadena de fuente lista para CSS/SVG/canvas a partir del valor del FontPicker (o de un estilo).
 * - Vacío o inválido → la cadena del peso pedido.
 * - "Segoe UI" a secas (o "Segoe UI, sans-serif"…) → la cadena completa con wf_segoe-ui.
 * - Se quitan los caracteres que permitirían salir de la declaración CSS (; { } < > \ y saltos de línea).
 */
export function fontStack(value?: string | null, weight: FontWeightName = "normal"): string {
    const v = String(value ?? "").replace(/[;{}<>\\\r\n]/g, "").trim();
    if (!v) return FONT_STACKS[weight];
    const first = v.split(",")[0].replace(/['"]/g, "").trim().toLowerCase();
    if (first.startsWith("segoe ui") && !/wf_segoe-ui/i.test(v)) {
        if (first === "segoe ui semibold") return FONT_STACK_SEMIBOLD;
        if (first === "segoe ui bold") return FONT_STACK_BOLD;
        if (first === "segoe ui light") return FONT_STACK_LIGHT;
        if (first === "segoe ui semilight") return FONT_STACK_SEMILIGHT;
        return FONT_STACKS[weight];
    }
    return v;
}

// ── Tamaños ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** px por pt (96 ppp / 72). */
export const PT_PX = 4 / 3;

/** Tamaño del panel (pt) → px para SVG, canvas y CSS en px. Valores no numéricos → el tamaño de etiqueta de dato. */
export function ptToPx(pt: number): number {
    const n = Number(pt);
    return (Number.isFinite(n) ? n : TEXT_DEFAULTS.dataLabel) * PT_PX;
}

/** px → pt, para medir en px y volver a pt (pocas veces hace falta). */
export function pxToPt(px: number): number {
    return Number(px) / PT_PX;
}

/**
 * Tamaño por defecto (pt) por tipo de texto, igual en toda la colección. Misma tabla en tipografia.json
 * (el auditor compara con ella los valores por defecto de cada visual y avisa si difieren).
 */
export const TEXT_DEFAULTS = {
    /** Cifra grande: callout de tarjeta, centro del donut. Encoge con el visual. */
    callout: 28,
    /** Etiqueta de la cifra / categoría de tarjeta. */
    calloutLabel: 12,
    /** Etiqueta de dato (igual que el nativo). */
    dataLabel: 9,
    /** Eje: valores y categorías (igual que el nativo). */
    axis: 9,
    /** Título de eje. */
    axisTitle: 10,
    /** Leyenda. */
    legend: 9,
    /** Título de small multiples / cabecera de panel (semibold). */
    smTitle: 10,
    /** Texto de tabla, filas y cabecera (cabecera semibold). */
    table: 9,
    /** Tooltip propio, solo si no se puede usar tooltipService. */
    tooltip: 9,
    /** Texto auxiliar: notas, fuente, totales pequeños. */
    note: 8,
    /** Mínimo de accesibilidad (minTextSize). */
    minText: 7
} as const;
export type TextKind = keyof typeof TEXT_DEFAULTS;

/** Shorthand CSS/canvas: cssFont(9, fontFamily, "600") → "600 12px 'Segoe UI', wf_segoe-ui_normal, …". */
export function cssFont(pt: number, family?: string | null, weight: string | number = "normal", italic = false): string {
    return (italic ? "italic " : "") + weight + " " + ptToPx(pt) + "px " + fontStack(family);
}

// ── Números ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** Lo único que se necesita del host: su cultura. Así la pieza no depende de la versión de powerbi-visuals-api. */
export interface HostConCultura {
    locale?: string;
}

export interface FormatterOptions {
    /** Decimales fijos. Sin él, los del formatString. */
    precision?: number;
    /** Sistema de unidades; por defecto 2 (WholeUnits) cuando se pasa value, el de la cartera (114.635 → 114,64K). */
    displayUnitSystemType?: number;
    /** Segundo valor de referencia para elegir unidad (ejes). */
    value2?: number;
    allowFormatBeautification?: boolean;
    /** Formato que se aplica si la medida no trae formatString. */
    fallbackFormat?: string;
}

const cache = new Map<string, valueFormatter.IValueFormatter>();

/**
 * Formateador de la cartera: valueFormatter con la cultura del informe (host.locale) y el formatString de la medida.
 *
 * @param host   el IVisualHost del visual (solo se lee host.locale)
 * @param format formatString de la columna/medida (o el dinámico); "0.0%" para porcentajes
 * @param value  unidad de visualización: 0 = sin escalar, 1e3 miles, 1e6 millones… o el valor máximo para "auto".
 *               Sin él, la librería no escala.
 */
export function formatterFor(host: HostConCultura | null | undefined, format?: string | null, value?: number,
                             opciones: FormatterOptions = {}): valueFormatter.IValueFormatter {
    const culture = (host && host.locale) || undefined;
    const fmt = format || opciones.fallbackFormat || undefined;
    const key = [culture, fmt, value, opciones.precision, opciones.displayUnitSystemType, opciones.value2,
                 opciones.allowFormatBeautification].join("|");
    let f = cache.get(key);
    if (!f) {
        const o: valueFormatter.ValueFormatterOptions = { format: fmt, cultureSelector: culture };
        if (value !== undefined) {
            o.value = value;
            o.displayUnitSystemType = opciones.displayUnitSystemType ?? 2;
        } else if (opciones.displayUnitSystemType !== undefined) {
            o.displayUnitSystemType = opciones.displayUnitSystemType;
        }
        if (opciones.value2 !== undefined) o.value2 = opciones.value2;
        if (opciones.precision !== undefined) o.precision = opciones.precision;
        if (opciones.allowFormatBeautification !== undefined) o.allowFormatBeautification = opciones.allowFormatBeautification;
        f = valueFormatter.create(o);
        if (cache.size > 200) cache.clear();
        cache.set(key, f);
    }
    return f;
}

/** Atajo: un valor formateado. Nunca lanza; si la librería falla, devuelve String(v). */
export function formatValue(host: HostConCultura | null | undefined, v: unknown, format?: string | null, value?: number,
                            opciones?: FormatterOptions): string {
    if (v === null || v === undefined) return "";
    try {
        return formatterFor(host, format, value, opciones).format(v);
    } catch (_) {
        return String(v);
    }
}

/** Porcentaje en la cultura del informe ("45,2 %" en es-ES). v = 0.452 → 45,2 %. */
export function formatPercent(host: HostConCultura | null | undefined, v: number, decimals = 1): string {
    const fmt = "0" + (decimals > 0 ? "." + "0".repeat(decimals) : "") + "%";
    return formatValue(host, v, fmt);
}
