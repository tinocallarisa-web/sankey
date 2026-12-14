"use strict";

/*
 * Sankey Diagram by TCViz — hito 0 (núcleo dibujable, gratis).
 * Especificación: C:\tcviz\utillaje\notas\sankey-SPEC.md. Base: andamiaje de Stacked Column & Bar Chart 1.0.
 *
 * Piezas: src/model.ts (filas → nodos y cintas, modos pares / etapas), src/layout.ts (disposición propia y
 * determinista, escala única), src/comun/* (tipografía, marca de agua y paleta comunes: no se editan aquí).
 *
 * Reglas de certificación que este fichero respeta (memorias de la cartera):
 *  - Un renderingStarted y un renderingFinished/Failed por update(), que es síncrona. Los repintados internos (licencia,
 *    selección, hover, teclado) llaman a draw()/paint()/setHover(), NUNCA a this.update().
 *  - Identidades por columna de nodo (withCategory) con tope MAX_IDS; por encima, selección solo dentro del visual.
 *  - Sin persistProperties en el callback de selección ni en update(); sin general.filter; allowInteractions de
 *    hostCapabilities; textContent, nunca innerHTML.
 *  - Medidas leídas de categorical.values[i], nunca grouped().
 */

import powerbi from "powerbi-visuals-api";
import "./../style/visual.less";
import {
    HtmlSubSelectableClass, HtmlSubSelectionHelper, SubSelectableDisplayNameAttribute,
    SubSelectableObjectNameAttribute, SubSelectableTypeAttribute,
} from "powerbi-visuals-utils-onobjectutils";
import { dataViewWildcard } from "powerbi-visuals-utils-dataviewutils";
import { STRINGS } from "./strings";
import { LANDING_ICON } from "./landingIcon";
import { createProWatermark, renderProWatermark } from "./comun/watermark";
import { styleSeriesColor } from "./comun/paleta";
import { FONT_STACK, fontStack, ptToPx, TEXT_DEFAULTS, formatterFor, formatPercent } from "./comun/tipografia";
import { buildModel, attachComparison, Model, MNode, MLink, DataMode, SEP } from "./model";
import { explainChange, Explain, FlowKey } from "./explain";
import { layout, ribbonPath, backPath, LayoutOut, LNode, Rect } from "./layout";
import { groupStages, groupPairs, GroupOut } from "./grouping";
import { migrate, MigrOut } from "./migration";
import { crearPanelFormato, cambiosFormato, EspecificacionFormato, PanelFormato, PropiedadFormato } from "./comun/plantilla";

import VisualConstructorOptions = powerbi.extensibility.visual.VisualConstructorOptions;
import VisualUpdateOptions = powerbi.extensibility.visual.VisualUpdateOptions;
import IVisual = powerbi.extensibility.visual.IVisual;
import IVisualHost = powerbi.extensibility.visual.IVisualHost;
import ISelectionId = powerbi.visuals.ISelectionId;
import ISelectionManager = powerbi.extensibility.ISelectionManager;
import DataView = powerbi.DataView;
import DataViewValueColumn = powerbi.DataViewValueColumn;
import DataViewCategoryColumn = powerbi.DataViewCategoryColumn;

// build-test.js la rellena con "test AAAA-MM-DD HH:MM v1.0.0.N"; en producción va vacía y no se pinta.
const TEST_STAMP = ""; // TEST_STAMP_MARKER

const SVG = "http://www.w3.org/2000/svg";

// ─── Licencia (patrón de StackedColumn y Gantt) ───────────────────────────────

/** Plan de pago. El Service ID que llega es editor.oferta.plan; se acepta también el Plan ID solo. */
const PLAN_IDS = ["sankey-pro"];
/** Y cualquier otro plan de pago de esta oferta (tramos, anual, privados) sin sacar versión. */
const OFFER_PREFIX = "tino_callarisa.sankey-tcviz.";
const STATE_ACTIVE = 1;
const STATE_WARNING = 2;
/** LicenseNotificationType.General: const enum, en runtime hace falta el número. */
const NOTIFY_GENERAL = 0;

function matchesPlan(sp: string, planId: string): boolean {
    return sp === planId || sp.endsWith("." + planId);
}
function isOurPaidPlan(spIdentifier: unknown): boolean {
    const sp = String(spIdentifier ?? "");
    if (PLAN_IDS.some(id => matchesPlan(sp, id))) return true;
    return sp.startsWith(OFFER_PREFIX) && !/free/i.test(sp.slice(OFFER_PREFIX.length));
}

/**
 * Tope duro de identidades por select(): Desktop convierte la lista en ORs anidados y con miles revienta su pila
 * (RangeError en SelectRefFinder.visitOr, Donut 25-11). Por encima, la selección se ve solo dentro del visual, con aviso.
 */
const MAX_IDS = 1000;
/** Small multiples: tope de paneles, y los que enseña la vista previa Pro. Separador del prefijo de panel en las claves. */
const MAX_PANELS = 36;
/** Dot flow (SPEC §4, §9): tope de entidades; por encima se apaga y lo dice. */
const DOT_MAX = 5000;
/** Un punto de Dot flow: posición, radio, fila representativa de la entidad, cinta y desplazamiento dentro de ella. */
interface DotHit { x: number; y: number; r: number; rep: number; link: string; off: number; stops: { x: number; y: number }[]; color: string; }

/** Comparison: ancho en px de la marca de comparación al final de cada cinta. */
const CMP_MARK = 3;
const PREVIEW_PANELS = 4;
const PSEP = "\u0002";
/** Ventana de 30.000 filas + 10 bloques más (unas 330.000; 25 en migración). */
/**
 * Fechas que llegan como texto ISO (Desktop 09-12, migración con Mes de tipo fecha: «2024-12-31T23:00:00.000Z», la medianoche
 * local en UTC). Si la columna es de fecha, se convierte a Date para formatearla en la hora local y con el formato del modelo.
 */
function asDate(col: DataViewCategoryColumn, v: unknown): unknown {
    if (typeof v !== "string" || !col?.source?.type?.dateTime) return v;
    const d = new Date(v);
    return isNaN(d.getTime()) ? v : d;
}

const MAX_FETCH_ROUNDS = 10;
/**
 * Tope de nodos (rechazo 1180.2.4 del 14-12-2026: con 100.004 filas el visual dejaba de responder). Si una columna tiene más
 * de AUTO_CAP nombres distintos, se agrupan los pequeños: los AUTO_TOP mayores de cada etapa y el resto en «Other», con el
 * volumen conservado y la cuenta en la línea de estado. Un grupo de más de MAX_EXPAND miembros no se despliega.
 */
const AUTO_CAP = 200;
const AUTO_TOP = 50;
const MAX_EXPAND = 200;
/** Lo que no se puede agrupar (pares con nodos que son origen y destino) y aun así no cabe: no se dibuja, se explica. */
const MAX_LINKS = 5000;
const MAX_NODES = 1000;
/** Migración: 25 bloques de 30.000 = 750.000 filas (50.000 entidades × 12 periodos caben de sobra). */
const MAX_FETCH_ROUNDS_MIGR = 25;

/** Enlaces de la pantalla de inicio. Solo los que existen: un enlace a 404 es causa de rechazo (antes de enviar, pedirlo). */
const URL_GUIDE = "https://tinocallarisa-web.github.io/sankey/support.html";
const URL_PRODUCT = "";
const URL_VIDEO = "";

// ─── Ajustes ──────────────────────────────────────────────────────────────────

interface Settings {
    template: string; guide: boolean; copyFormat: boolean;
    nodeOrder: string; blankStage: string; lockLayout: boolean; savedOrder: string;
    groupMode: string; groupPct: number; groupTopN: number; groupLabel: string; groupRemember: boolean; groupState: string;
    nodeFill: string; nodeWidth: number; nodeGap: number; nodeShape: string;
    flowColorBy: string; flowFill: string; flowOpacity: number; flowCurv: number; arrows: string; flowMinWidth: number; flowBundle: string; dotFlow: boolean; dotSize: number;
    labels: boolean; labelContent: string; flowLabels: boolean; flowContent: string; headers: boolean;
    labelFontFamily: string; labelFontSize: number; labelBold: boolean; labelColor: string; labelUnits: string; nameBold: boolean; headerBold: boolean;
    statusShow: boolean;
    smCols: number; smGap: number; smScale: string; smTitleFontFamily: string; smTitleSize: number; smTitleColor: string; smTitleBold: boolean;
    smTitleAlign: string; smBackground: string; smBorder: boolean; smBorderColor: string;
    hcMode: string; a11yFocusColor: string; a11yFocusWidth: number; minTextSize: number;
    background: string; bgTransparent: boolean;
    cmpGhost: boolean; cmpLabel: string; cmpColor: string; cmpExplain: boolean; cmpExplainN: number;
}

/** Tamaños de letra en pt (tabla común de la colección, src/comun/tipografia.ts). */
const DEFAULTS: Settings = {
    template: "report", guide: true, copyFormat: false,
    nodeOrder: "model", blankStage: "blank", lockLayout: false, savedOrder: "",
    // Agrupar apagado por defecto: nada se esconde sin que el autor lo pida.
    groupMode: "off", groupPct: 3, groupTopN: 0, groupLabel: "", groupRemember: false, groupState: "",
    nodeFill: "", nodeWidth: 0, nodeGap: 0, nodeShape: "bar",
    // Cintas al 38 % con el color del origen (SPEC §3: 35–40 %).
    flowColorBy: "auto", flowFill: "", flowOpacity: 38, flowCurv: 50, arrows: "auto", flowMinWidth: 0, flowBundle: "off",
    // Dot flow (Pro): apagado por defecto; solo se dibuja en migración.
    dotFlow: false, dotSize: 0,
    labels: true, labelContent: "all", flowLabels: true, flowContent: "value", headers: true,
    labelFontFamily: FONT_STACK, labelFontSize: TEXT_DEFAULTS.dataLabel, labelBold: false, labelColor: "", labelUnits: "auto", nameBold: true, headerBold: true,
    statusShow: true,
    // Escala común por defecto (SPEC §7): el mismo grosor es el mismo valor en todos los paneles.
    smCols: 0, smGap: 12, smScale: "shared", smTitleFontFamily: FONT_STACK, smTitleSize: TEXT_DEFAULTS.smTitle, smTitleColor: "", smTitleBold: true,
    smTitleAlign: "left", smBackground: "", smBorder: false, smBorderColor: "#E1DFDD",
    hcMode: "auto", a11yFocusColor: "#1F4E80", a11yFocusWidth: 2, minTextSize: TEXT_DEFAULTS.minText,
    background: "", bgTransparent: false,
    // Comparison (Pro): marca de la comparación al final de cada cinta y cambio en % en las etiquetas.
    cmpGhost: true, cmpLabel: "pct", cmpColor: "",
    // «What explains the change»: panel a la derecha con los 5 flujos que más mueven el total (puente que cuadra).
    cmpExplain: true, cmpExplainN: 5,
};

/** Clave de ajuste → [objeto, propiedad] de capabilities.json (tools/gen_capabilities.py). */
const PROPS: Record<keyof Settings, [string, string]> = {
    template: ["style", "template"], guide: ["style", "guide"], copyFormat: ["style", "copyFormat"],
    nodeOrder: ["order", "nodeOrder"], blankStage: ["order", "blankStage"], lockLayout: ["order", "lockLayout"], savedOrder: ["order", "saved"],
    groupMode: ["clustering", "mode"], groupPct: ["clustering", "threshold"], groupTopN: ["clustering", "topN"], groupLabel: ["clustering", "label"],
    groupRemember: ["clustering", "remember"], groupState: ["clustering", "state"],
    nodeFill: ["nodes", "fill"], nodeWidth: ["nodes", "width"], nodeGap: ["nodes", "gap"], nodeShape: ["nodes", "shape"],
    flowColorBy: ["flows", "colorBy"], flowFill: ["flows", "fill"], flowOpacity: ["flows", "opacity"], flowCurv: ["flows", "curvature"],
    arrows: ["flows", "arrows"], flowMinWidth: ["flows", "minWidth"], flowBundle: ["flows", "bundle"],
    dotFlow: ["flows", "dotFlow"], dotSize: ["flows", "dotSize"],
    labels: ["labels", "show"], labelContent: ["labels", "content"], flowLabels: ["labels", "flowLabels"], flowContent: ["labels", "flowContent"],
    headers: ["labels", "headers"], labelFontFamily: ["labels", "fontFamily"], labelFontSize: ["labels", "fontSize"], labelBold: ["labels", "bold"],
    labelColor: ["labels", "color"], labelUnits: ["labels", "units"], nameBold: ["labels", "nameBold"], headerBold: ["labels", "headerBold"],
    statusShow: ["status", "show"],
    smCols: ["smallMultiples", "columns"], smGap: ["smallMultiples", "gap"], smScale: ["smallMultiples", "scale"],
    smTitleFontFamily: ["smallMultiples", "titleFontFamily"], smTitleSize: ["smallMultiples", "titleSize"], smTitleColor: ["smallMultiples", "titleColor"],
    smTitleBold: ["smallMultiples", "titleBold"], smTitleAlign: ["smallMultiples", "titleAlign"], smBackground: ["smallMultiples", "background"],
    smBorder: ["smallMultiples", "border"], smBorderColor: ["smallMultiples", "borderColor"],
    hcMode: ["accessibility", "highContrast"], a11yFocusColor: ["accessibility", "focusColor"], a11yFocusWidth: ["accessibility", "focusWidth"],
    minTextSize: ["accessibility", "minTextSize"],
    background: ["background", "color"], bgTransparent: ["background", "transparent"],
    cmpGhost: ["comparison", "ghost"], cmpLabel: ["comparison", "labels"], cmpColor: ["comparison", "color"],
    cmpExplain: ["comparison", "explain"], cmpExplainN: ["comparison", "explainCount"],
};

/**
 * Estilos de la colección (mismos tokens que KPI Card, Treemap, Marimekko y Stacked Column): una página se lee como un
 * solo informe. Report theme y Classic gratis; los seis, Pro con vista previa. Una plantilla solo rellena lo que el
 * usuario no ha tocado. Alto contraste manda sobre el estilo.
 */
const PRO_STYLES = ["boardroom", "ledger", "editorial", "signal", "aurora", "terrace"];
interface StyleTokens { bg: string; text: string; axis: string; grid: string; plan: string; up: string; down: string; series: string[]; font?: string; grad?: string; }
const STYLE_TOKENS: Record<string, StyleTokens> = {
    boardroom: { bg: "#16263D", text: "#F2F0E8", axis: "#9FB0C6", grid: "#2A3E5C", plan: "#6FCF97", up: "#6FCF97", down: "#EB8A7B", series: ["#C9A45C", "#8FB8E8", "#EB8A7B", "#6FCF97", "#C5D3E3"] },
    ledger: { bg: "#FBF8EF", text: "#231F16", axis: "#6E6652", grid: "#D9D2BE", plan: "#946A10", up: "#2F6B3B", down: "#A32A2A", series: ["#7A1F1F", "#3A3528", "#2F6B3B", "#946A10", "#B7AD92"], font: "Georgia, serif" },
    editorial: { bg: "#FFFFFF", text: "#111111", axis: "#5F5F5F", grid: "#E2E2E2", plan: "#111111", up: "#111111", down: "#D7263D", series: ["#D7263D", "#111111", "#5F5F5F", "#BDBDBD", "#8C1C2B"], font: "Georgia, serif" },
    signal: { bg: "#FFFFFF", text: "#14202B", axis: "#566472", grid: "#D9DEE4", plan: "#B7791F", up: "#1F7A4D", down: "#C0392B", series: ["#1F7A4D", "#14202B", "#B7791F", "#C0392B", "#9AA5B1"] },
    aurora: { bg: "#10395E", text: "#FFFFFF", axis: "#C5D3E3", grid: "#3A5C7E", plan: "#FFD27D", up: "#7CE7D0", down: "#FF9DB0", series: ["#7CE7D0", "#FFD27D", "#FF9DB0", "#9DB7FF", "#C5D3E3"], grad: "linear-gradient(135deg, #1B1147, #10395E 50%, #0B5A5E)" },
    terrace: { bg: "#FBF5EC", text: "#3A2A1E", axis: "#7A6450", grid: "#E5D6C2", plan: "#5E7128", up: "#5E7128", down: "#B5372A", series: ["#B5532A", "#5E7128", "#B5782A", "#B5372A", "#C9A77E"] },
};
/** Paleta Classic: los colores por defecto de Power BI, fijos aunque cambie el tema. */
const CLASSIC = ["#118DFF", "#12239E", "#E66C37", "#6B007B", "#E044A7", "#744EC2", "#D9B300", "#D64550", "#197278", "#1AAB40"];
/** Cuántos colores del tema se piden (claves fijas, siempre en el mismo orden: el color sale del nombre, no del orden). */
const THEME_SLOTS = 12;
const TEMPLATES: Record<string, Partial<Settings>> = { report: {}, classic: {} };
for (const k of PRO_STYLES) TEMPLATES[k] = {};

function templateName(raw: unknown): string {
    const v = String(raw ?? "") || DEFAULTS.template;
    return TEMPLATES[v] ? v : DEFAULTS.template;
}

type Objects = powerbi.DataViewObjects | undefined;

function readSettings(objects: Objects): Settings {
    const tplName = templateName(objects?.["style"]?.["template"]);
    const tpl = TEMPLATES[tplName];
    const out: any = {};
    for (const key of Object.keys(PROPS) as (keyof Settings)[]) {
        const [obj, prop] = PROPS[key];
        const raw = objects?.[obj]?.[prop];
        if (raw !== undefined && raw !== null) {
            out[key] = typeof raw === "object" && (raw as any).solid ? (raw as any).solid.color : raw;
        } else {
            out[key] = tpl[key] !== undefined ? tpl[key] : DEFAULTS[key];
        }
    }
    out.template = tplName;
    return out as Settings;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));

/** FNV-1a de 32 bits: el color de un nodo sale de su nombre, no de su posición (no cambia al filtrar). */
function hashName(s: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
}

/** Generador pseudoaleatorio con semilla (mulberry32): el mismo nombre da siempre la misma posición de punto. */
function seeded(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Celda de la rejilla de búsqueda de puntos (px). */
const DOT_CELL = 12;

/** Punto del borde superior de una cinta en u ∈ [0, 1] del recorrido (mismas cúbicas que ribbonPath). */
function curveAt(stops: { x: number; y: number }[], curv: number, u: number): { x: number; y: number } {
    const nseg = stops.length - 1;
    const k = Math.min(nseg - 1, Math.floor(u * nseg));
    const t = u * nseg - k;
    const a = stops[k], b = stops[k + 1];
    const dx = (b.x - a.x) * curv;
    const mt = 1 - t;
    const x = mt * mt * mt * a.x + 3 * mt * mt * t * (a.x + dx) + 3 * mt * t * t * (b.x - dx) + t * t * t * b.x;
    const y = mt * mt * mt * a.y + 3 * mt * mt * t * a.y + 3 * mt * t * t * b.y + t * t * t * b.y;
    return { x, y };
}

/** Punto del borde superior de una cinta en la x dada (busca el tramo y resuelve la cúbica por bisección). */
function curveAtX(stops: { x: number; y: number }[], curv: number, x: number): { x: number; y: number } {
    const nseg = stops.length - 1;
    let k = 0;
    while (k < nseg - 1 && x > stops[k + 1].x) k++;
    let lo = k / nseg, hi = (k + 1) / nseg;
    for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (curveAt(stops, curv, mid).x < x) lo = mid; else hi = mid;
    }
    return curveAt(stops, curv, (lo + hi) / 2);
}

/** Línea que recorre la cinta a dy del borde superior (recorrido de un punto de Dot flow). */
function curveLine(stops: { x: number; y: number }[], curv: number, dy: number): string {
    const f = (v: number) => v.toFixed(1);
    let d = `M${f(stops[0].x)},${f(stops[0].y + dy)}`;
    for (let i = 1; i < stops.length; i++) {
        const a = stops[i - 1], b = stops[i];
        const dx = (b.x - a.x) * curv;
        d += ` C${f(a.x + dx)},${f(a.y + dy)} ${f(b.x - dx)},${f(b.y + dy)} ${f(b.x)},${f(b.y + dy)}`;
    }
    return d;
}

// ─── Color: contraste ─────────────────────────────────────────────────────────

const RGB_CACHE = new Map<string, [number, number, number] | null>();
function hexToRgb(hex: string): [number, number, number] | null {
    const key = hex || "";
    const hit = RGB_CACHE.get(key);
    if (hit !== undefined) return hit;
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(key.trim());
    let out: [number, number, number] | null = null;
    if (m) {
        let h = m[1];
        if (h.length === 3) h = h.split("").map(c => c + c).join("");
        out = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    if (RGB_CACHE.size > 5000) RGB_CACHE.clear();
    RGB_CACHE.set(key, out);
    return out;
}
/** Distancia de color aproximada (RGB ponderado, «redmean»): 0 igual, ~765 opuestos. */
function colorDist(a: string, b: string): number {
    const x = hexToRgb(a), y = hexToRgb(b);
    if (!x || !y) return a === b ? 0 : 999;
    const rm = (x[0] + y[0]) / 2, dr = x[0] - y[0], dg = x[1] - y[1], db = x[2] - y[2];
    return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}
/** Por debajo de esta distancia dos colores se leen como el mismo (Horeca y Almacén Central en la prueba del 07-12). */
const SIMILAR = 150;

function luminance(hex: string): number {
    const c = hexToRgb(hex);
    if (!c) return 1;
    const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
function contrastRatio(a: string, b: string): number {
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** El color elegido si se lee (≥ 4,5:1) sobre el fondo; si no, blanco o casi negro. */
/** Color que se ve: `c` con opacidad `a` sobre `bg` (para elegir texto claro u oscuro encima de una cinta). */
function mixHex(c: string, bg: string, a: number): string {
    const x = hexToRgb(c), y = hexToRgb(bg);
    if (!x || !y) return bg;
    const h = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
    return "#" + [0, 1, 2].map(i => h(x[i] * a + y[i] * (1 - a))).join("");
}

function readableInk(chosen: string, bg: string): string {
    if (!hexToRgb(bg)) return chosen || "#252423";
    if (chosen && hexToRgb(chosen) && contrastRatio(chosen, bg) >= 4.5) return chosen;
    return contrastRatio("#FFFFFF", bg) >= contrastRatio("#252423", bg) ? "#FFFFFF" : "#252423";
}

// ─── Tipos de dibujo ──────────────────────────────────────────────────────────

/** Algo que se puede seleccionar: un nodo («n:») o una cinta («l:»), con sus identidades. */
interface Item { key: string; ids: ISelectionId[]; node?: MNode; link?: MLink; }
interface ProFeature { id: string; label: string; }
interface HC { on: boolean; fg: string; bg: string; sel: string; }
type Tier = "s" | "m" | "l";
interface Panel { name: string; pfx: string; model: Model; lay: LayoutOut | null; }

// ─── Visual ───────────────────────────────────────────────────────────────────

export class Visual implements IVisual {
    private host: IVisualHost;
    private root: HTMLDivElement;
    private svg: SVGSVGElement;
    private landingEl: HTMLDivElement;
    private watermarkEl: HTMLDivElement;
    private noteEl: HTMLDivElement;
    /** «What explains the change» (Pro): panel HTML a la derecha del diagrama. */
    private explainEl: HTMLDivElement;
    private explain: Explain | null = null;
    private guideEl: HTMLDivElement;
    private liveEl: HTMLDivElement;
    private stampEl: HTMLDivElement;
    private selectionManager: ISelectionManager;
    private events: powerbi.extensibility.IVisualEventService;
    private loc: powerbi.extensibility.ILocalizationManager;
    private measureCtx: CanvasRenderingContext2D | null = null;
    private s: Settings = DEFAULTS;
    private model: Model | null = null;
    private lay: LayoutOut | null = null;
    private items = new Map<string, Item>();
    /** Clave de identidad → items. */
    private idToItems = new Map<string, string[]>();
    private colors = new Map<string, string>();
    /** Selector de cada nodo (color por nodo en el panel). */
    private nodeSelector = new Map<string, any>();
    private linkColors = new Map<string, string>();
    private rowVal: number[] = [];
    /** Orden guardado (claves de nodo) más reciente: el del arrastre se usa ya, antes de que vuelva por update(). */
    private localOrder: string[] | null = null;
    /** Color flows by First / Last stage: cada cinta en franjas por el nodo de esa etapa de sus filas (modo etapas). */
    private linkBands = new Map<string, { node: string; v: number }[]>();
    /** Agrupar y plegar: estado en memoria (SPEC §3), se repinta con readData() + draw() sin eventos. */
    private expandedGroups = new Set<string>();
    private collapsedDown = new Set<string>();
    private grp: GroupOut | null = null;
    /** Small multiples (Pro): un modelo por valor del rol Small multiples, con claves de nodo prefijadas («P3\u0002…»). */
    private panels: Panel[] = [];
    private panelTotal = 0;
    private nWide = 0;
    /** Texto fuera de las tarjetas de los paneles (línea de estado): se lee contra el fondo del visual. */
    private offCard = false;
    /**
     * Estado guardado: se aplica solo cuando llega del informe uno distinto del último visto y que no escribimos nosotros
     * (si no, el repintado del clic, con el update() anterior, deshacía el propio clic).
     */
    private stateSeen: string | null = null;
    private stateWritten = new Set<string>();
    private stateTimer: number | null = null;
    private localOrderSrc = "";
    private persistTimer: number | null = null;
    private dragging = false;
    private justDragged = false;
    private emptyReason = "";
    /** Nodos y cintas cuando hay demasiados para dibujar (emptyReason «toomany»). */
    private tooMany = { nodes: 0, links: 0 };
    private mode: DataMode = "pairs";
    private valueFormat: string | undefined;
    private nodeFmt = new Map<string, string | undefined>();
    private measureName = "";
    /** Comparison (Pro): nombre de la medida, si se dibuja, y lo que solo existe en la comparación (no se dibuja). */
    private cmpName = "";
    private cmpLost = { n: 0, sum: 0 };
    private colNames: string[] = [];
    private tipCols: DataViewValueColumn[] = [];
    /** Columna de Value del último update (formato por fila de las cintas). */
    private valColEff: DataViewValueColumn | undefined;
    private lastOptions: VisualUpdateOptions | null = null;
    private lastDv: DataView | undefined;
    private hasData = false;
    private restoredIds: ISelectionId[] = [];
    /** Selección por encima de MAX_IDS: solo dentro del visual, con aviso. */
    private localKeys: Set<string> | null = null;
    private clickKeys: Set<string> | null = null;
    private clickIds = new Set<string>();
    private localRows = 0;
    private keySeq = 0;
    private keyboardNav = false;
    private focusKey = "";
    private sc = 1;
    private tier: Tier = "m";
    private curLook: StyleTokens | null = null;
    private themePal: string[] = [];
    private hoverKey: string | null = null;
    private drawNotes: string[] = [];
    public visualOnObjectFormatting: powerbi.extensibility.visual.VisualOnObjectFormatting;
    private subSelectionHelper: HtmlSubSelectionHelper;
    private formatMode = false;
    private guideStep = 2;
    private panelFormato: PanelFormato | null = null;
    private lastFetchCount = 0;
    private fetchRounds = 0;
    private truncatedAt = 0;
    /** Migración (SPEC §4): activa, su resultado y la fila que da identidad (color por nodo) a cada nodo de estado. */
    private migrOn = false;
    private migrInfo: MigrOut | null = null;
    private migrIdRow = new Map<string, number>();
    /** Dot flow (Pro): cinta → filas representativas de sus entidades; nombre de cada entidad; las resaltadas. */
    private dotLinks: Map<string, number[]> | null = null;
    private dotEnt = new Map<number, string>();
    private dotHl: Set<number> | null = null;
    /** Entidades si Dot flow está pedido pero se pasa del tope (0 = no). */
    private dotOver = 0;
    /** Puntos dibujados (coordenadas del SVG) y rejilla para encontrar el punto bajo el ratón. */
    private dotHits: DotHit[] = [];
    private dotGrid = new Map<string, DotHit[]>();
    private dotHoverRep = -1;
    private dotEntityName = "";

    // Licencia
    private isPro = false; // ISPRO_MARKER
    private licenseRequested = false;
    private licenseResolved = false;
    private licenseEnvUnsupported = false;
    private lastBlockedNotice = "";
    private licenseIconShown = false;
    private licenseIconTimer: number | null = null;
    private destroyed = false;

    constructor(options: VisualConstructorOptions) {
        this.host = options.host;
        this.events = options.host.eventService;
        this.loc = options.host.createLocalizationManager();
        this.selectionManager = options.host.createSelectionManager();

        this.root = document.createElement("div");
        this.root.className = "tcsk";
        options.element.appendChild(this.root);
        this.svg = document.createElementNS(SVG, "svg") as SVGSVGElement;
        this.svg.setAttribute("role", "listbox");
        this.svg.setAttribute("aria-multiselectable", "true");
        this.root.appendChild(this.svg);
        this.landingEl = document.createElement("div");
        this.landingEl.className = "tcsk-landing";
        this.root.appendChild(this.landingEl);
        this.noteEl = document.createElement("div");
        this.noteEl.className = "tcsk-note";
        this.root.appendChild(this.noteEl);
        this.explainEl = document.createElement("div");
        this.explainEl.className = "tcsk-explain";
        this.explainEl.setAttribute("role", "region");
        this.root.appendChild(this.explainEl);
        this.liveEl = document.createElement("div");
        this.liveEl.className = "tcsk-live";
        this.liveEl.setAttribute("aria-live", "polite");
        this.root.appendChild(this.liveEl);
        this.stampEl = document.createElement("div");
        this.stampEl.className = "tcsk-stamp";
        this.root.appendChild(this.stampEl);
        this.watermarkEl = createProWatermark(this.root);
        this.guideEl = document.createElement("div");
        this.guideEl.className = "tcsk-guide";
        this.root.appendChild(this.guideEl);
        try { this.measureCtx = document.createElement("canvas").getContext("2d"); } catch { this.measureCtx = null; }

        this.subSelectionHelper = HtmlSubSelectionHelper.createHtmlSubselectionHelper({
            hostElement: options.element,
            subSelectionService: options.host.subSelectionService,
            selectionIdCallback: () => undefined,
        });
        this.visualOnObjectFormatting = {
            getSubSelectionStyles: (subs) => this.getSubSelectionStyles(subs),
            getSubSelectionShortcuts: (subs) => this.getSubSelectionShortcuts(subs),
            getSubSelectables: (filter) => this.subSelectionHelper.getAllSubSelectables(filter),
        };

        this.svg.addEventListener("click", (e) => {
            if ((e.target as Element).closest?.("[data-item],[data-head]")) return;
            if (!this.canInteract || this.formatMode) return;
            this.localKeys = null;
            this.restoredIds = [];
            this.selectionManager.clear().then(() => this.paint());
        });
        this.svg.addEventListener("contextmenu", (e) => {
            if ((e.target as Element).closest?.("[data-item]")) return;
            e.preventDefault();
            if (!this.canInteract) return;
            this.selectionManager.showContextMenu({} as ISelectionId, { x: e.clientX, y: e.clientY });
        });
        // Marcadores y selección hecha desde fuera: solo repintar. Nunca persistProperties aquí.
        this.selectionManager.registerOnSelectCallback((ids: ISelectionId[]) => {
            this.restoredIds = ids || [];
            this.localKeys = null;
            this.paint();
        });
    }

    public destroy(): void {
        this.destroyed = true;
        this.cancelLicenseIcon();
    }

    private get canInteract(): boolean {
        const h: any = this.host;
        return (h.hostCapabilities?.allowInteractions ?? h.allowInteractions) !== false;
    }

    // ── Textos ────────────────────────────────────────────────────────────────

    /**
     * Primero la tabla del bundle (src/strings.ts): Power BI Desktop solo traduce con getDisplayName las claves
     * declaradas en capabilities.json, y los textos propios del visual no lo están. Fallback: idioma → idioma base → en-US.
     */
    private t(key: string, fallback: string): string {
        const own = this.stringsFor()?.[key];
        if (own) return own;
        try { const v = this.loc.getDisplayName(key); return v && v !== key ? v : fallback; } catch { return fallback; }
    }

    private stringsFor(): Record<string, string> | undefined {
        const loc = String(this.host?.locale || "");
        if (!loc || /^en/i.test(loc)) return undefined;
        if (STRINGS[loc]) return STRINGS[loc];
        const lang = loc.split("-")[0].toLowerCase();
        const k = Object.keys(STRINGS).sort().find(x => x.toLowerCase().startsWith(lang + "-"));
        return k ? STRINGS[k] : undefined;
    }

    private get culture(): string { return this.host.locale; }
    /** Árabe y hebreo (SPEC §8): el HTML del visual va de derecha a izquierda; el diagrama sigue de izquierda a derecha. */
    private get rtl(): boolean { return /^(ar|he)(-|$)/i.test(String(this.host?.locale || "")); }
    /** Flecha de los nombres de flujo: en RTL se lee al revés. */
    /**
     * Nombres de un flujo unidos con la flecha. En RTL cada nombre va aislado (FSI…PDI): si no, los nombres en alfabeto
     * latino formarían un tramo de izquierda a derecha y la flecha «←» apuntaría al revés del flujo.
     */
    private joinFlow(parts: string[]): string {
        return this.rtl ? parts.map(p => "\u2068" + p + "\u2069").join(" ← ") : parts.join(" → ");
    }

    // ── Update ────────────────────────────────────────────────────────────────

    public update(options: VisualUpdateOptions): void {
        this.events.renderingStarted(options);
        try {
            this.lastOptions = options;
            const dv = options.dataViews?.[0];
            this.lastDv = dv;
            this.s = readSettings(dv?.metadata?.objects);
            this.formatMode = !!(options as any).formatMode;
            this.subSelectionHelper.setFormatMode(this.formatMode);
            if (dv && this.streamSegments(options, dv)) {
                // Se ha pedido el siguiente bloque: Power BI volverá a llamar a update() con todo junto. Mientras, aviso con
                // las filas que ya han llegado (con muchas filas tarda segundos y no debe parecer colgado).
                this.showLoading(this.lastFetchCount);
                this.events.renderingFinished(options);
                return;
            }
            this.readData();
            if (this.hasData) this.requestLicense();
            this.draw();
            this.updateOutlines(options);
            this.events.renderingFinished(options);
        } catch (e) {
            this.events.renderingFailed(options, String(e));
            console.error("[Sankey]", e);
        }
    }

    /** Filas por bloques (window 30000): pide el siguiente mientras Power BI diga que hay más (metadata.segment). */
    private streamSegments(options: VisualUpdateOptions, dv: DataView): boolean {
        const op = (options as any).operationKind;
        if (op !== 1 && op !== 2) { this.lastFetchCount = 0; this.fetchRounds = 0; }
        this.truncatedAt = 0;
        if (!(dv.metadata as any)?.segment) return false;
        const loaded = dv.categorical?.categories?.[0]?.values?.length ?? 0;
        // Migración: una fila por entidad y periodo (prueba Desktop 09-12: 600.000 filas en 20 bloques, 9,6 s).
        const migrRoles = !!dv.metadata?.columns?.some(c => c.roles?.["entity"]);
        if (loaded > this.lastFetchCount && this.fetchRounds < (migrRoles ? MAX_FETCH_ROUNDS_MIGR : MAX_FETCH_ROUNDS)) {
            this.lastFetchCount = loaded;
            this.fetchRounds++;
            if (this.host.fetchMoreData(true)) return true;
        }
        this.truncatedAt = loaded;
        return false;
    }

    // ── Pro: qué se pide y qué se dibuja ──────────────────────────────────────

    private isEditing(): boolean {
        const vm = (this.lastOptions as any)?.viewMode;
        return typeof vm === "number" && vm !== 0;
    }

    /** Vista previa: sin licencia, editando y con la licencia ya leída. En lectura, siempre el resultado gratuito. */
    private isPreview(): boolean {
        return !this.isPro && this.isEditing() && this.licenseResolved && !this.licenseEnvUnsupported;
    }

    private get proActive(): boolean { return this.isPro || this.isPreview(); }

    private roleBound(role: string): boolean {
        return !!this.lastDv?.metadata?.columns?.some(c => c.roles?.[role]);
    }

    /**
     * Funciones de pago que el informe está pidiendo: estilos de la colección, Node group por campo, Dot flow, Comparison y
     * Small multiples. Solo se anuncia lo que se dibuja (una ruta de compra a nada es rechazo).
     */
    private attemptedPro(): ProFeature[] {
        const out: ProFeature[] = [];
        if (PRO_STYLES.indexOf(this.s.template) >= 0) out.push({ id: "style", label: this.t("Feat_style", "style templates") });
        if (this.s.groupMode === "field" && this.roleBound("nodeGroup")) out.push({ id: "nodeGroup", label: this.t("Feat_nodeGroup", "group nodes by field") });
        if (this.roleBound("panel")) out.push({ id: "panel", label: this.t("Feat_panel", "small multiples") });
        if (this.roleBound("comparison")) out.push({ id: "comparison", label: this.t("Feat_comparison", "budget or prior period comparison") });
        if (this.migrOn && this.s.dotFlow) out.push({ id: "dotFlow", label: this.t("Feat_dotFlow", "dot flow (one dot per entity)") });
        return out;
    }

    /** Ajustes que se dibujan: sin Pro activo, cada función de pago vuelve a su valor gratuito. */
    private effective(): Settings {
        if (this.proActive) return this.s;
        let s = { ...this.s };
        if (PRO_STYLES.indexOf(s.template) >= 0) {
            const objs = this.lastDv?.metadata?.objects || {};
            const raw = readSettings({ ...objs, style: { ...(objs["style"] || {}), template: "report" } });
            s = { ...raw, template: "report" };
        }
        if (s.groupMode === "field") s.groupMode = "off"; // lector Free: todo desplegado (y la nota lo dice)
        s.dotFlow = false;
        return s;
    }

    private look(): StyleTokens | null { return this.curLook; }
    private computeLook(): StyleTokens | null {
        const t = this.effective().template;
        return !this.hc().on && PRO_STYLES.indexOf(t) >= 0 ? STYLE_TOKENS[t] : null;
    }
    private pageBg(): string {
        const hc = this.hc();
        if (hc.on) return hc.bg;
        // Fondo del visual: Transparent (se ve el informe) > color elegido en Background > el del estilo.
        // Con small multiples el texto va sobre la tarjeta del panel: su fondo (Panel background o el del estilo).
        const lk = this.look();
        if (this.panels.length && !this.offCard) {
            const card = this.panelFill();
            if (card) return card;
        }
        if (!this.s.bgTransparent) {
            if (hexToRgb(this.s.background || "")) return this.s.background;
            if (lk) return lk.bg;
        }
        // Sin fondo propio se ve el del informe. Si el tema lo da, ese; si no, un tema con texto claro es un tema oscuro
        // (prueba Desktop 08-12: con tema oscuro el texto se forzaba a oscuro contra un blanco supuesto y no se veía).
        const p: any = this.host.colorPalette;
        const bg = p?.background?.value;
        if (hexToRgb(bg || "")) return bg;
        const fg = p?.foreground?.value;
        return hexToRgb(fg || "") && luminance(fg) > 0.5 ? "#201F1E" : "#FFFFFF";
    }
    /** Fondo de la tarjeta de cada panel: Panel background, o el del estilo (Tino, 08-12: el estilo va en la tarjeta). */
    private panelFill(): string {
        const sb = this.effective().smBackground;
        if (hexToRgb(sb || "")) return sb;
        return this.look()?.bg ?? "";
    }

    private inkMain(): string {
        const hc = this.hc();
        if (hc.on) return hc.fg;
        const p: any = this.host.colorPalette;
        return readableInk(this.effective().labelColor || this.look()?.text || p?.foreground?.value || "#252423", this.pageBg());
    }
    private inkDim(): string {
        const hc = this.hc();
        if (hc.on) return hc.fg;
        const p: any = this.host.colorPalette;
        const want = this.look()?.axis ?? p?.foregroundNeutralSecondary?.value ?? "#605E5C";
        // El gris secundario del tema también tiene que leerse sobre el fondo (cifras y cabeceras; prueba Desktop 08-12:
        // gris oscuro sobre fondo oscuro). Si no llega a 4,5:1, un gris sacado de la tinta principal hacia el fondo.
        const bg = this.pageBg();
        if (!hexToRgb(bg) || !hexToRgb(want) || contrastRatio(want, bg) >= 4.5) return want;
        const ink = this.inkMain();
        for (const a of [0.75, 0.85, 1]) { const c = mixHex(ink, bg, a); if (contrastRatio(c, bg) >= 4.5) return c; }
        return ink;
    }

    // ── Datos ─────────────────────────────────────────────────────────────────

    private num(v: any): number | null {
        if (v === null || v === undefined || v === "") return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
    }

    /**
     * Texto de un valor de categoría. Fechas en HORA LOCAL (nunca toISOString) con el formato de la columna o, sin
     * formato, mes y año si es día 1.
     */
    private label(col: DataViewCategoryColumn, v: unknown): string {
        if (v === null || v === undefined || v === "") return this.t("UI_Blank", "(Blank)");
        v = asDate(col, v);
        if (v instanceof Date) {
            const f = col.source.format;
            if (f) { try { return formatterFor(this.host, f).format(v); } catch { /* sigue */ } }
            try {
                if (v.getDate() === 1 && v.getHours() === 0) return new Intl.DateTimeFormat(this.culture, { month: "short", year: "numeric" }).format(v);
                return new Intl.DateTimeFormat(this.culture, { year: "numeric", month: "2-digit", day: "2-digit" }).format(v);
            } catch { return v.toDateString(); }
        }
        if (typeof v === "number" && col.source.format) {
            try { return formatterFor(this.host, col.source.format).format(v); } catch { /* sigue */ }
        }
        return String(v);
    }

    /**
     * Cabecera de periodo en migración: con fechas la acorta el visual (decisión de Tino 10-12: «Wednesday, January 01, 2025»
     * con el formato largo del modelo no cabía). La precisión sale de todos los periodos: todos día 1 de enero → «2025»; todos
     * día 1 → «ene 2025»; si no, fecha corta numérica. Las fechas a medianoche UTC (Desktop las manda en texto ISO con «Z»)
     * se leen en UTC para que en España no pase a ser la 01:00 ni en América el día anterior. Sin fechas, la etiqueta normal.
     */
    private periodHeader(col: DataViewCategoryColumn, row: number, n: number): string {
        const d0 = asDate(col, col.values[row]);
        if (!(d0 instanceof Date)) return this.label(col, col.values[row]);
        let utc = true, day1 = true, jan = true;
        for (let i = 0; i < n; i++) {
            const d = asDate(col, col.values[i]);
            if (!(d instanceof Date) || isNaN(d.getTime())) continue;
            if (utc && (d.getUTCHours() || d.getUTCMinutes())) utc = false;
            if (!utc && !(d.getHours() === 0 && d.getMinutes() === 0)) { utc = false; }
            const dd = utc ? d.getUTCDate() : d.getDate(), mm = utc ? d.getUTCMonth() : d.getMonth();
            if (dd !== 1) { day1 = false; jan = false; break; }
            if (mm !== 0) jan = false;
        }
        const opt: Intl.DateTimeFormatOptions = jan ? { year: "numeric" } : day1 ? { month: "short", year: "numeric" } : { year: "numeric", month: "2-digit", day: "2-digit" };
        if (utc) opt.timeZone = "UTC";
        try { return new Intl.DateTimeFormat(this.culture, opt).format(d0); } catch { return this.label(col, col.values[row]); }
    }

    private rowFormat(col: { objects?: powerbi.DataViewObjects[] } | undefined, i: number): string | undefined {
        const f = (col?.objects?.[i] as any)?.general?.formatString;
        return typeof f === "string" && f ? f : undefined;
    }

    /** Color de la regla fx (nodes.fill / flows.fill) en la fila i: según el host llega en la columna de valor o de categoría. */
    private ruleOf(cols: { objects?: powerbi.DataViewObjects[] }[], obj: string, i: number): string | null {
        for (const c of cols) {
            const col = (c?.objects?.[i] as any)?.[obj]?.fill?.solid?.color;
            if (typeof col === "string" && col) return col;
        }
        return null;
    }

    private keyOf(id: any): string {
        const k = id?.getKey?.();
        if (typeof k === "string") return k;
        const sel = id?.getSelector?.();
        return sel ? JSON.stringify(sel) : "#" + (++this.keySeq);
    }

    /** Construye el modelo, los colores y las identidades. hasData = false → pantalla de inicio o pista. */
    private readData(): void {
        const dv = this.lastDv;
        this.model = null; this.items.clear(); this.idToItems.clear(); this.colors.clear(); this.linkColors.clear(); this.nodeFmt.clear();
        this.hasData = false; this.emptyReason = ""; this.migrOn = false; this.migrInfo = null; this.dotLinks = null; this.dotEnt.clear(); this.dotHl = null; this.dotOver = 0; this.colNames = []; this.rowVal = []; this.cmpName = ""; this.cmpLost = { n: 0, sum: 0 }; this.explain = null;
        const cat = dv?.categorical;
        const cats = cat?.categories || [];
        const vcols: DataViewValueColumn[] = cat?.values ? Array.from(cat.values) : [];
        const byRole = (r: string) => cats.filter(c => c.source.roles?.[r]);
        const srcCol = byRole("source")[0], tgtCol = byRole("target")[0];
        const stageCols = byRole("stages");
        const eCol = byRole("entity")[0], pCol = byRole("period")[0], stCol = byRole("state")[0];
        const migr = (eCol ? 1 : 0) + (pCol ? 1 : 0) + (stCol ? 1 : 0);
        const valCol = vcols.find(c => c.source.roles?.["values"]);
        this.tipCols = vcols.filter(c => c.source.roles?.["tooltips"]);
        const anyGroup = !!(srcCol || tgtCol || stageCols.length || migr);
        const cmpCol = vcols.find(c => c.source.roles?.["comparison"] && !c.source.roles?.["values"]);
        if (!anyGroup && !valCol) { this.emptyReason = "landing"; return; }
        // Modo por roles, sin interruptor (SPEC §1). Combinación incompleta → pista, nunca error.
        if (srcCol || tgtCol) {
            if (!srcCol) { this.emptyReason = "needSource"; return; }
            if (!tgtCol) { this.emptyReason = "needTarget"; return; }
            this.mode = "pairs";
        } else if (stageCols.length) {
            if (stageCols.length < 2) { this.emptyReason = "needStages"; return; }
            this.mode = "stages";
        } else if (migr) {
            // Migración (SPEC §4): se dibuja como dos etapas, estado inicial → estado final (src/migration.ts).
            if (!eCol || !pCol || !stCol) { this.emptyReason = "needMigr"; return; }
            this.mode = "stages";
        }
        else { this.emptyReason = "needFields"; return; }
        const isMigr = !srcCol && !tgtCol && !stageCols.length;
        this.migrOn = isMigr;
        if (!valCol) { this.emptyReason = isMigr ? "needValueMigr" : "needValue"; return; }

        const s = this.effective();
        const n = (srcCol || stageCols[0] || eCol).values.length;
        const strOf = (c: DataViewCategoryColumn, i: number) => { const v = c.values[i]; return v === null || v === undefined || v === "" ? null : String(v); };
        const mg: MigrOut | null = isMigr ? migrate({ n, entity: i => strOf(eCol, i), period: i => asDate(pCol, pCol.values[i]), state: i => strOf(stCol, i) }) : null;
        this.migrInfo = mg;
        const K = isMigr ? 2 : stageCols.length;
        this.valColEff = valCol;
        this.measureName = valCol.source.displayName;
        this.valueFormat = valCol.source.format || undefined;
        const vals = valCol.values as unknown[];
        const hls = (valCol.highlights as unknown[]) || null;
        // Migración: solo la fila representativa de cada entidad lleva valor; las demás no cuentan.
        const inRep = (i: number) => !mg || mg.rep.has(i);
        for (let i = 0; i < n; i++) this.rowVal.push(inRep(i) ? (this.num(vals[i]) ?? 0) : 0);
        const blank = this.t("UI_Blank", "(Blank)");
        const lab = (c: DataViewCategoryColumn, i: number) => this.label(c, c.values[i]);
        const valueOf = (i: number) => (inRep(i) ? this.num(vals[i]) : null);
        // Resaltado cruzado en migración: la entidad se resalta entera si cualquiera de sus filas lo está.
        let hlOf: ((i: number) => number | null) | null = hls ? (i => this.num(hls[i])) : null;
        if (mg && hls) {
            const on = new Set<number>();
            mg.rowsOf.forEach((rows, r) => { if (rows.some(x => { const h = this.num(hls[x]); return h !== null && h !== 0; })) on.add(r); });
            hlOf = i => (on.has(i) ? this.num(vals[i]) : null);
        }
        const srcF = srcCol ? ((i: number) => lab(srcCol, i)) : undefined;
        const tgtF = tgtCol ? ((i: number) => lab(tgtCol, i)) : undefined;
        const nNew = this.t("UI_NodeNew", "New"), nLost = this.t("UI_NodeLost", "Lost");
        const stateFirst = new Map<string, number>();
        if (mg) for (let i = 0; i < n; i++) { if (stCol.values[i] === null || stCol.values[i] === undefined || stCol.values[i] === "") continue; const nm = lab(stCol, i); if (!stateFirst.has(nm)) stateFirst.set(nm, i); }
        const stageF = mg ? ((c: number, i: number) => {
            const r = mg.rep.get(i);
            if (!r) return null;
            if (c === 0) return r[0] === null ? nNew : lab(stCol, i);
            return r[1] === null ? nLost : lab(stCol, mg.lastRow.get(i));
        }) : stageCols.length ? ((c: number, i: number) => { const v = stageCols[c].values[i]; return v === null || v === undefined || v === "" ? null : lab(stageCols[c], i); }) : undefined;
        // Agrupar pequeños y plegar ramas (NET07/08): cambian los nombres antes del modelo; el volumen se conserva.
        if (s.groupRemember && s.groupState !== this.stateSeen) {
            this.stateSeen = s.groupState;
            if (!this.stateWritten.has(s.groupState)) try {
                const st = JSON.parse(s.groupState || "{}");
                this.expandedGroups = new Set(Array.isArray(st.e) ? st.e.filter((x: unknown) => typeof x === "string") : []);
                this.collapsedDown = new Set(Array.isArray(st.c) ? st.c.filter((x: unknown) => typeof x === "string") : []);
            } catch { /* estado ilegible: se ignora */ }
        }
        const ngCol = byRole("nodeGroup")[0];
        let autoCap = false;
        if (!mg) {
            const ncols = this.mode === "stages" ? (stageF ? K : 0) : (srcF && tgtF ? 2 : 0);
            for (let c = 0; c < ncols && !autoCap; c++) {
                const seen = new Set<string>();
                for (let i = 0; i < n; i++) {
                    const nm = this.mode === "stages" ? stageF(c, i) : (c === 0 ? srcF(i) : tgtF(i));
                    if (nm === null || nm === undefined) continue;
                    seen.add(nm);
                    if (seen.size > AUTO_CAP) { autoCap = true; break; }
                }
            }
        }
        const gOpts = { field: ngCol ? ((i: number) => { const v = ngCol.values[i]; return v === null || v === undefined || v === "" ? null : lab(ngCol, i); }) : null,
            // Con el tope automático y sin «Small nodes» elegido, solo cuenta el top N: con el % por defecto (3 %) mil
            // orígenes pequeños irían todos a «Other» y no se vería ninguno.
            mode: autoCap ? "small" : s.groupMode, pct: autoCap && s.groupMode !== "small" ? 0 : clamp(s.groupPct, 0, 50),
            topN: autoCap ? Math.min(AUTO_TOP, Math.round(clamp(s.groupTopN, 0, 1000)) || AUTO_TOP) : Math.round(clamp(s.groupTopN, 0, 1000)),
            label: String(s.groupLabel || "").trim() || this.t("UI_Other", "Other"), fromLabel: this.t("UI_From", "From"),
            expanded: this.expandedGroups, collapsed: this.collapsedDown };
        // Un panel de small multiples es el mismo cálculo con las filas de los demás paneles a nulo (no cuentan).
        const build = (val: (i: number) => number | null, hl: ((i: number) => number | null) | null): { grp: GroupOut; model: Model } => {
        const grp = this.mode === "stages" ? groupStages(n, K, val, stageF, gOpts) : groupPairs(n, val, srcF, tgtF, gOpts);
        const model = buildModel({
            mode: this.mode, n,
            value: val,
            highlight: hl,
            src: grp.src ?? srcF,
            tgt: grp.tgt ?? tgtF,
            stage: grp.stage ?? stageF,
            stageEnd: grp.stageEnd,
            stageCount: K, blankStage: mg ? "skip" : s.blankStage, blankLabel: blank,
        });
        if (mg) {
            // Mismo orden «Data model» a los dos lados (primera aparición del estado en todas las filas): quedarse en un
            // estado se ve como una cinta casi horizontal. New arriba a la izquierda, Lost abajo a la derecha.
            for (const nd of model.nodes) {
                if (nd.col === 0 && nd.name === nNew && !stateFirst.has(nd.name)) nd.first = -1;
                else if (nd.col === 1 && nd.name === nLost && !stateFirst.has(nd.name)) nd.first = n + 1;
                else nd.first = stateFirst.get(nd.name) ?? nd.first;
            }
            // Las filas de cada nodo y cinta pasan a ser las de sus entidades enteras; las filas sin valor no son ceros.
            const expand = (rows: number[]) => { const out: number[] = []; for (const r of rows) { const all = mg.rowsOf.get(r); if (all) out.push(...all); } return out; };
            for (const nd of model.nodes) {
                const r0 = nd.rows[0];
                if (r0 !== undefined && !this.migrIdRow.has(nd.key) && nd.name !== (nd.col === 0 ? nNew : nLost)) this.migrIdRow.set(nd.key, nd.col === 0 ? r0 : mg.lastRow.get(r0));
                nd.rows = expand(nd.rows);
            }
            for (const l of model.links) l.rows = expand(l.rows);
            model.stats.zeros = Math.max(0, model.stats.zeros - (n - mg.rep.size));
            model.stats.rows = mg.entities;
        }
        return { grp, model };
        };
        this.migrIdRow = new Map();
        const built = build(valueOf, hlOf);
        const grp = built.grp, model = built.model;
        if (model.links.length > MAX_LINKS || model.nodes.length > MAX_NODES) {
            this.tooMany = { nodes: model.nodes.length, links: model.links.length };
            this.emptyReason = "toomany";
            return;
        }
        // Comparison (Pro): mismas filas, otra medida. Lo que solo está en la comparación no se dibuja y se cuenta.
        const cmpVals = cmpCol && this.proActive ? (cmpCol.values as unknown[]) : null;
        const cmpOf = cmpVals ? ((i: number) => this.num(cmpVals[i])) : null;
        if (cmpOf) {
            this.cmpName = cmpCol.source.displayName;
            attachComparison(model, cmpOf);
            for (let i = 0; i < n; i++) {
                const v = valueOf(i), c = cmpOf(i);
                if ((v === null || !isFinite(v) || v === 0) && c !== null && isFinite(c) && c !== 0) { this.cmpLost.n++; this.cmpLost.sum += c; }
            }
            // «What explains the change»: con los nombres que se dibujan (agrupar y plegar incluidos).
            const srcN = grp.src ?? srcF, tgtN = grp.tgt ?? tgtF, stN = grp.stage ?? stageF;
            const flowOf = (i: number): FlowKey | null => {
                if (this.mode === "pairs") {
                    const a = srcN(i), z = tgtN(i);
                    return { key: a + SEP + z, name: this.joinFlow([a, z]), link: "l:p" + SEP + a + "\u0002p" + SEP + z };
                }
                const path: string[] = [];
                for (let c = 0; c < K; c++) {
                    let nm = stN(c, i);
                    if (nm === null) {
                        if (s.blankStage === "skip") continue;
                        if (s.blankStage === "end") break;
                        nm = blank;
                    }
                    path.push(nm);
                    if (grp.stageEnd && grp.stageEnd(c, i)) break;
                }
                return path.length < 2 ? null : { key: path.join(SEP), name: this.joinFlow(path) };
            };
            this.explain = explainChange(n, valueOf, cmpOf, flowOf, Math.round(clamp(s.cmpExplainN, 1, 10)));
        }
        this.grp = grp;
        this.model = model;
        // Dot flow (Pro, SPEC §4): un punto por entidad en la cinta de su estado inicial → final. Por encima del tope se apaga
        // y la línea de estado lo dice (no se dibuja una muestra: un punto que falta mentiría sobre a quién se sigue).
        if (mg && s.dotFlow) {
            if (mg.rep.size > DOT_MAX) this.dotOver = mg.rep.size;
            else {
                this.dotLinks = new Map();
                this.dotEntityName = eCol.source.displayName;
                for (const l of model.links) {
                    const reps = l.rows.filter(r => mg.rep.has(r) && this.rowVal[r] > 0);
                    if (!reps.length) continue;
                    this.dotLinks.set(l.key, reps);
                    for (const r of reps) this.dotEnt.set(r, lab(eCol, r));
                }
                if (hlOf) {
                    this.dotHl = new Set();
                    this.dotEnt.forEach((_, r) => { const h = hlOf(r); if (h !== null && h !== 0) this.dotHl.add(r); });
                }
            }
        }
        if (mg) this.colNames = [mg.firstPeriodRow, mg.lastPeriodRow].map(r => (r < 0 ? "" : this.periodHeader(pCol, r, n)));
        else if (this.mode === "stages") this.colNames = stageCols.map(c => c.source.displayName);
        else this.colNames = [srcCol.source.displayName, tgtCol.source.displayName];

        // ── Identidades por columna de nodo (SPEC §1): el mismo nombre en dos etapas son dos nodos ──
        const allCats = cats;
        const idOf = (cols: DataViewCategoryColumn[], row: number) => {
            let b = this.host.createSelectionIdBuilder();
            for (const c of cols) b = b.withCategory(c, row);
            return b.createSelectionId();
        };
        const nodeCols = (nd: MNode): [DataViewCategoryColumn, number][] => {
            if (this.mode === "pairs") {
                const out: [DataViewCategoryColumn, number][] = [];
                if (nd.srcRows.length) out.push([srcCol, nd.srcRows[0]]);
                if (nd.tgtRows.length) out.push([tgtCol, nd.tgtRows[0]]);
                return out;
            }
            if (mg) { const r = this.migrIdRow.get(nd.key); return r !== undefined ? [[stCol, r]] : []; }
            return nd.rows.length ? [[stageCols[nd.stage], nd.rows[0]]] : [];
        };
        // Con varias columnas en categories, identity[i] es la de la FILA i entera, no la del valor de esa columna (Donut,
        // 25-11-2026; Sankey hito 0 en Desktop: Girona filtraba una sola fila). Cada marca pasa la identidad de TODAS sus
        // filas (withCategory en cada columna de la fila). Por encima de MAX_IDS selectKeys selecciona solo dentro del visual.
        const rowIdCache = new Map<number, ISelectionId>();
        const rowId = (r: number) => {
            let id = rowIdCache.get(r);
            if (!id) { id = idOf(allCats, r); rowIdCache.set(r, id); }
            return id;
        };
        const idsOfRows = (rows: number[]) => Array.from(new Set(rows)).map(rowId);
        const nodeSelector = new Map<string, any>();
        for (const nd of model.nodes) {
            const sel = nodeCols(nd).map(([c, r]) => idOf([c], r));
            if (sel.length) nodeSelector.set(nd.key, (sel[0] as any).getSelector?.());
        }
        const panelCol = byRole("panel")[0];
        const usePanels = !!panelCol && this.proActive;
        const addItems = (model: Model) => {
        for (const nd of model.nodes) {
            const rows = this.mode === "pairs" ? nd.srcRows.concat(nd.tgtRows) : nd.rows;
            this.addItem("n:" + nd.key, idsOfRows(rows), { node: nd });
            this.nodeFmt.set(nd.key, this.fmtOfRows(valCol, nd.rows));
        }
        for (const l of model.links) {
            this.addItem("l:" + l.key, idsOfRows(l.rows), { link: l });
        }
        };
        if (!usePanels) addItems(model);

        // ── Colores: override por nodo > regla fx > color fijo > hash del nombre sobre la paleta ──
        const look = this.computeLook();
        const hc = this.hc();
        this.themePal = [];
        if (!look && s.template !== "classic") {
            for (let k = 0; k < THEME_SLOTS; k++) this.themePal.push(this.host.colorPalette.getColor("tcsk-slot-" + k).value);
        }
        // Paleta de candidatos: el hash del nombre da el color preferido; si choca con uno igual o parecido en la misma
        // columna o en las vecinas, se prueba el siguiente (prueba Desktop 07-12: Lleida y Reus del mismo ocre).
        const pal: string[] = look ? Array.from({ length: look.series.length * 2 }, (_, i) => styleSeriesColor(look.series, i))
            : s.template === "classic" || !this.themePal.length ? CLASSIC.slice() : this.themePal.slice();
        const byName = new Map<string, string>();
        // Colores distintos ya usados por columna (un Set: con 100.000 nodos una lista con repetidos hacía la elección cuadrática
        // y Math.min(...lista) desbordaba la pila; rechazo 1180.2.4 del 14-12-2026). Como mucho, tantos como la paleta.
        const usedByCol: Set<string>[] = Array.from({ length: model.ncol }, () => new Set<string>());
        const palColor = (nd: { name: string; col: number }): string => {
            const prev = byName.get(nd.name);
            if (prev) return prev; // mismo nombre en dos etapas: mismo color
            const near = new Set<string>();
            for (let c = nd.col - 1; c <= nd.col + 1; c++) if (c >= 0 && c < model.ncol) usedByCol[c].forEach(u => near.add(u));
            const h = hashName(nd.name);
            let best = pal[h % pal.length], bestD = -1;
            for (let i = 0; i < pal.length; i++) {
                const cand = pal[(h + i) % pal.length];
                let d = Infinity;
                near.forEach(u => { const x = colorDist(u, cand); if (x < d) d = x; });
                if (d >= SIMILAR) { best = cand; break; }
                if (d > bestD) { bestD = d; best = cand; } // todos parecidos: el más distinto
            }
            byName.set(nd.name, best);
            return best;
        };
        // Primero los colores fijados (override, fx, color fijo, signo), que ocupan su sitio; después la paleta, en orden
        // estable (columna, nombre) para que el mismo dato dé siempre los mismos colores.
        const pending: MNode[] = [];
        for (const nd of model.nodes) {
            let c: string | null = null;
            for (const [col, r] of nodeCols(nd)) {
                const own = (col.objects?.[r]?.["nodes"]?.["nodeColor"] as any)?.solid?.color;
                if (own) { c = own; break; }
            }
            if (!c && nd.rows.length) c = this.ruleOf([valCol, ...allCats], "nodes", nd.rows[0]);
            if (!c && s.nodeFill) c = s.nodeFill;
            // Grupo y rama plegada: gris neutro, para que no se lean como una categoría más.
            // No entran en el reparto (no ocupan color): así agrupar o desplegar no cambia el color de los demás.
            // Migración: New y Lost no son estados, son entradas y salidas del periodo: gris, sin ocupar color.
            if (!c && mg && nd.name === (nd.col === 0 ? nNew : nLost) && !this.migrIdRow.has(nd.key)) { this.colors.set(nd.key, hc.on ? hc.fg : (look?.grid ?? "#A19F9D")); continue; }
            if (!c && (this.grp?.groups.has(nd.key) || this.grp?.from.has(nd.key))) { this.colors.set(nd.key, hc.on ? hc.fg : (look?.grid ?? "#A19F9D")); continue; }
            if (!c) { pending.push(nd); continue; }
            usedByCol[nd.col].add(c);
            this.colors.set(nd.key, hc.on ? hc.fg : c);
        }
        // Los miembros escondidos dentro de un grupo reservan su color en la columna del grupo, como si se vieran.
        const ghosts: { key: string; name: string; col: number }[] = [];
        this.grp?.groups.forEach((g, gk) => {
            const gn = model.byKey.get(gk);
            // Un grupo que no se puede desplegar (más de MAX_EXPAND miembros) no reserva colores: nunca se verán.
            if (gn && g.members.length <= MAX_EXPAND) for (const mk of g.members) ghosts.push({ key: "", name: mk.slice(mk.lastIndexOf(SEP) + 1), col: gn.col });
        });
        const queue = (pending as { key: string; name: string; col: number }[]).concat(ghosts);
        queue.sort((a, b) => a.col - b.col || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.key < b.key ? -1 : 1));
        for (const nd of queue) {
            const c = palColor(nd);
            usedByCol[nd.col].add(c);
            if (nd.key) this.colors.set(nd.key, hc.on ? hc.fg : c);
        }
        const neutral = look?.grid ?? "#B3B0AD";
        // Franjas: la primera (o última) etapa de cada fila decide su color; la cinta conserva su grosor total.
        this.linkBands = new Map();
        const bandBy = this.mode === "stages" && (s.flowColorBy === "first" || s.flowColorBy === "last") && !s.flowFill ? s.flowColorBy : "";
        const colorLinks = (model: Model) => {
        const rowEnd = new Map<number, MNode>();
        if (bandBy) {
            for (const nd of model.nodes) for (const r of nd.rows) {
                const cur = rowEnd.get(r);
                if (!cur || (bandBy === "first" ? nd.col < cur.col : nd.col > cur.col)) rowEnd.set(r, nd);
            }
        }
        for (const l of model.links) {
            let c: string | null = l.rows.length ? this.ruleOf([valCol, ...allCats], "flows", l.rows[0]) : null;
            if (!c && s.flowFill) c = s.flowFill;
            if (!c) {
                const by = s.flowColorBy;
                const sn = model.byKey.get(l.s), tn = model.byKey.get(l.t);
                if (by === "neutral") c = neutral;
                else if (by === "target") c = this.colors.get(tn.key);
                else c = this.colors.get(sn.key);
                if (bandBy) {
                    const acc = new Map<string, number>();
                    for (const r of l.rows) {
                        const v = this.rowVal[r];
                        const nd = rowEnd.get(r);
                        if (v > 0 && nd) acc.set(nd.key, (acc.get(nd.key) || 0) + v);
                    }
                    if (acc.size > 1 || (acc.size === 1 && !acc.has(bandBy === "first" ? l.s : l.t))) {
                        const tot = Array.from(acc.values()).reduce((a, b) => a + b, 0);
                        this.linkBands.set(l.key, Array.from(acc.entries()).map(([node, v]) => ({ node, v: v / tot })));
                    } else if (acc.size === 1) c = this.colors.get(Array.from(acc.keys())[0]);
                }
            }
            this.linkColors.set(l.key, hc.on ? hc.fg : c);
        }
        };
        if (!usePanels) colorLinks(model);

        // ── Small multiples (Pro): un modelo por panel con los mismos colores (por clave y, si no, por nombre) ──
        this.panels = []; this.panelTotal = 0;
        if (usePanels) {
            const names: string[] = [], rowsBy = new Map<string, Set<number>>();
            for (let i = 0; i < n; i++) {
                const p = lab(panelCol, i);
                let set = rowsBy.get(p);
                if (!set) { set = new Set(); rowsBy.set(p, set); names.push(p); }
                set.add(i);
            }
            this.panelTotal = names.length;
            const gray = hc.on ? hc.fg : (look?.grid ?? "#A19F9D");
            names.slice(0, this.isPreview() ? PREVIEW_PANELS : MAX_PANELS).forEach((pname, pi) => {
                const inP = rowsBy.get(pname);
                const pb = build(i => (inP.has(i) ? valueOf(i) : null), hlOf ? (i => (inP.has(i) ? hlOf(i) : null)) : null);
                if (cmpOf) attachComparison(pb.model, i => (inP.has(i) ? cmpOf(i) : null));
                const pm = pb.model, pfx = "P" + pi + PSEP;
                for (const nd of pm.nodes) {
                    const own = this.colors.get(nd.key);
                    const c = own ?? (pb.grp.groups.has(nd.key) || pb.grp.from.has(nd.key) ? gray : (hc.on ? hc.fg : palColor(nd)));
                    nd.key = pfx + nd.key;
                    this.colors.set(nd.key, c);
                }
                for (const l of pm.links) { l.key = pfx + l.key; l.s = pfx + l.s; l.t = pfx + l.t; }
                pm.byKey = new Map(pm.nodes.map(nd => [nd.key, nd] as [string, MNode]));
                addItems(pm);
                colorLinks(pm);
                this.panels.push({ name: pname, pfx, model: pm, lay: null });
            });
        }
        this.nodeSelector = nodeSelector;
        this.hasData = model.nodes.length > 0 && model.links.length > 0;
        if (!this.hasData) this.emptyReason = "nodata";
    }

    private addItem(key: string, ids: ISelectionId[], extra: { node?: MNode; link?: MLink }): void {
        this.items.set(key, { key, ids, ...extra });
        for (const id of ids) {
            const k = this.keyOf(id);
            const list = this.idToItems.get(k);
            if (list) { if (list.indexOf(key) < 0) list.push(key); } else this.idToItems.set(k, [key]);
        }
    }

    /** Formato de un agregado: el dinámico si todas sus filas traen el mismo; si no, el de la columna. */
    private fmtOfRows(col: DataViewValueColumn, rows: number[]): string | undefined {
        let f: string | undefined | null = null;
        for (const r of rows) {
            const x = this.rowFormat(col, r) ?? this.valueFormat;
            if (f === null) f = x; else if (f !== x) return this.valueFormat;
        }
        return f ?? this.valueFormat;
    }

    // ── Números ───────────────────────────────────────────────────────────────

    private static isPct(fmt: string | undefined): boolean {
        return !!fmt && /%/.test(fmt.replace(/"[^"]*"|\\./g, ""));
    }
    private static defaultFmt(v: number): string {
        return Math.abs(v) >= 100 ? "#,0" : "#,0.##";
    }
    /** Valor completo (tooltip, lector de pantalla). */
    private fmtFull(v: number, fmt: string | undefined): string {
        if (v === null || v === undefined || !isFinite(v)) return this.t("UI_Blank", "(Blank)");
        try { return formatterFor(this.host, fmt || Visual.defaultFmt(v)).format(v); } catch { return String(v); }
    }
    /** Valor corto para etiquetas: formato de la medida + host.locale, con Display units (Auto: tres cifras significativas). */
    private fmtShort(v: number, fmt: string | undefined): string {
        if (v === null || v === undefined || !isFinite(v)) return "";
        const units = this.s.labelUnits;
        const f = fmt || this.valueFormat || Visual.defaultFmt(v);
        const fixed: Record<string, number> = { thousands: 1e3, millions: 1e6, billions: 1e9 };
        try {
            if (Visual.isPct(f) || units === "none") return formatterFor(this.host, f).format(v);
            if (fixed[units]) return formatterFor(this.host, f, fixed[units], { precision: 1 }).format(v);
            const a = Math.abs(v);
            if (a < 1000) return formatterFor(this.host, f).format(v);
            const unit = a >= 1e12 ? 1e12 : a >= 1e9 ? 1e9 : a >= 1e6 ? 1e6 : 1e3;
            const precision = Math.max(0, Math.min(2, 3 - (Math.floor(Math.log10(Math.max(a / unit, 1))) + 1)));
            return formatterFor(this.host, f, a, { precision }).format(v);
        } catch { return formatterFor(this.host, undefined).format(v); }
    }
    private pct(v: number, d = 0): string {
        return formatPercent(this.host, v, clamp(Math.round(d), 0, 3));
    }

    /**
     * Comparison: cambio contra la comparación para las etiquetas («+8 %», «−1,2 K», «new»). Vacío si no hay comparación o
     * si Labels está en Off. Sin comparación y con valor: «new» (un % contra cero no existe).
     */
    private cmpTag(v: number, c: number | null | undefined, fmt?: string): string {
        if (!this.cmpName || c === null || c === undefined || this.s.cmpLabel === "off") return "";
        if (!(c > 0)) return v > 0 ? this.t("UI_New", "new") : "";
        const d = v - c;
        if (this.s.cmpLabel === "abs") {
            if (Math.abs(d) < 1e-9 * Math.max(Math.abs(v), Math.abs(c))) return "±0";
            return (d > 0 ? "+" : "−") + this.fmtShort(Math.abs(d), fmt);
        }
        const r = d / c;
        if (Math.abs(r) < 0.005) return "±" + this.pct(0);
        return (r > 0 ? "+" : "−") + this.pct(Math.abs(r));
    }

    // ── Texto: medida y tamaño ────────────────────────────────────────────────

    /** Tamaño de letra en px: el del panel (pt → px) por la escala del visual, nunca bajo 8 px ni el mínimo de Accesibilidad. */
    private fz(pt: number): number {
        const minPx = Math.max(8, ptToPx(clamp(this.s.minTextSize, 5, 24)));
        return Math.max(minPx, ptToPx(clamp(pt, 5, 60)) * this.sc);
    }
    /** Cadena de fuente: si la elegida no trae familia genérica, se le añade la de la colección (nunca el Times del SVG). */
    private fam(raw: unknown): string {
        const v = typeof raw === "string" ? raw : "";
        const lk = this.look();
        if (lk?.font && (!v || v === FONT_STACK)) return lk.font;
        const f = fontStack(v);
        return /(^|,)\s*(serif|sans-serif|monospace|cursive|fantasy|system-ui)\s*$/i.test(f) ? f : f + ", " + FONT_STACK;
    }
    /** Ancho real de un texto (canvas measureText): las etiquetas se colocan midiendo, no estimando. */
    private tw(txt: string, px: number, family: string = FONT_STACK, bold = false): number {
        const ctx = this.measureCtx;
        if (!ctx) return txt.length * px * (bold ? 0.6 : 0.55);
        // tipografia: px (px ya viene convertido de pt con fz())
        ctx.font = (bold ? "600 " : "400 ") + px + "px " + family;
        return ctx.measureText(txt).width;
    }

    // ── Dibujo ────────────────────────────────────────────────────────────────

    private clearSvg(): void {
        while (this.svg.firstChild) this.svg.removeChild(this.svg.firstChild);
    }

    private el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: Element): SVGElementTagNameMap[K] {
        const e = document.createElementNS(SVG, tag) as SVGElementTagNameMap[K];
        for (const k in attrs) e.setAttribute(k, String(attrs[k]));
        parent.appendChild(e);
        return e;
    }

    /** Alto contraste: el del sistema (colores del tema de Windows) o forzado desde Accesibilidad. */
    private hc(): HC {
        const p: any = this.host.colorPalette;
        const sys = !!p?.isHighContrast;
        if (sys) return { on: true, fg: p?.foreground?.value || "#000000", bg: p?.background?.value || "#FFFFFF", sel: p?.foregroundSelected?.value || p?.foreground?.value || "#000000" };
        if (this.s.hcMode === "on") return { on: true, fg: "#000000", bg: "#FFFFFF", sel: "#1F4E80" };
        return { on: false, fg: "#000000", bg: "#FFFFFF", sel: "#000000" };
    }

    /** Dibuja con el último dataView. Lo usan update() y el repintado tras resolver la licencia (sin eventos). */
    /** Aviso de carga por bloques (texto, sin eventos de render propios: lo pinta el mismo update). */
    private showLoading(rows: number): void {
        let el = this.root.querySelector(".tcsk-loading") as HTMLElement | null;
        if (!el) {
            el = document.createElement("div");
            el.className = "tcsk-loading";
            el.setAttribute("role", "status");
            el.style.cssText = "position:absolute;left:8px;bottom:6px;z-index:5;font-size:11px;opacity:.8;pointer-events:none";
            this.root.appendChild(el);
        }
        el.style.color = this.hc().on ? this.hc().fg : "#605E5C";
        el.textContent = this.t("UI_Loading", "Loading rows…") + " " + this.fmtFull(rows, "#,0");
    }

    private draw(): void {
        if (this.destroyed || !this.lastOptions) return;
        this.root.querySelector(".tcsk-loading")?.remove();
        const vp = this.lastOptions.viewport;
        const hc = this.hc();
        this.curLook = this.hasData ? this.computeLook() : null;
        const look = this.curLook;
        // Background manda sobre el estilo; Transparent lo quita (prueba Desktop 08-12: el fondo crema del estilo se confundía
        // con el de los paneles y no había forma de quitarlo).
        this.root.style.background = hc.on ? hc.bg : this.s.bgTransparent ? "transparent"
            : (this.s.background || (look && !this.panels.length ? (look.grad ?? look.bg) : "transparent"));
        this.root.style.fontFamily = look?.font ?? FONT_STACK;
        this.root.dir = this.rtl ? "rtl" : "ltr";
        // Texto que escala con el visual (norma 20-11): por encima de ~760×440, el tamaño elegido.
        this.sc = clamp(Math.min(vp.width / 760, vp.height / 440), 0.6, 1);
        // Tres umbrales (SPEC §5): en pequeño se quitan textos, nunca nodos ni flujos.
        this.tier = vp.width < 420 || vp.height < 260 ? "s" : (vp.width >= 900 && vp.height >= 500 ? "l" : "m");
        this.subSelectable(this.root, "background", this.t("Obj_background", "Background"), powerbi.visuals.SubSelectionStylesType.Shape);
        this.guideEl.style.display = "none";
        this.hoverKey = null;
        this.renderStamp();
        if (!this.hasData) {
            this.clearSvg(); this.noteEl.style.display = "none"; this.explainEl.style.display = "none";
            renderProWatermark(this.watermarkEl, null);
            this.landing(vp.width, vp.height);
            this.warnings();
            return;
        }
        this.landingEl.style.display = "none";
        this.svg.style.display = "";
        const s = this.effective();
        const notes = this.statusItems();
        const noteH = notes.length && s.statusShow ? Math.ceil(this.fz(TEXT_DEFAULTS.note) + 6) : 0;
        const bodyH = Math.max(60, vp.height - noteH);
        const exW = this.explainWidth(s, vp.width, bodyH);
        this.render(s, vp.width - exW, bodyH);
        this.renderExplain(s, exW, bodyH);
        this.setNote(notes.concat(this.drawNotes));
        this.renderWatermark(vp.width, vp.height);
        this.renderGuide();
        this.renderFormatPanel();
        this.warnings();
        this.notifyProFeatureBlocked();
        this.paint();
    }

    /** Ancho del panel «What explains the change»: solo con comparación, a partir de tamaño medio y con sitio. */
    private explainWidth(s: Settings, W: number, H: number): number {
        const e = this.explain;
        if (!e || !this.cmpName || !s.cmpExplain || this.tier === "s" || W < 600 || H < 180) return 0;
        if (!e.items.length && Math.abs(e.other) === 0) return 0;
        return Math.round(clamp(W * 0.28, 200, 320));
    }

    /**
     * «What explains the change» (Pro): comparación → valor actual, y los flujos que más lo mueven con su cambio y una barra
     * proporcional; «Other flows» cierra el puente (lo mostrado + el resto = el cambio total). Pasar el ratón por un flujo de
     * pares resalta su cinta.
     */
    private renderExplain(s: Settings, pw: number, H: number): void {
        const el = this.explainEl;
        while (el.firstChild) el.removeChild(el.firstChild);
        const e = this.explain;
        el.style.display = pw && e ? "flex" : "none";
        if (!pw || !e) return;
        const hc = this.hc(), lk = this.look();
        const ink = hc.on ? hc.fg : this.inkMain(), dim = hc.on ? hc.fg : this.inkDim();
        const up = hc.on ? hc.fg : (lk?.up || "#2E7D32"), down = hc.on ? hc.fg : (lk?.down || "#C62828");
        const fs = this.fz(s.labelFontSize), fam = this.fam(s.labelFontFamily);
        el.style.width = pw + "px"; el.style.height = H + "px";
        el.style.fontFamily = fam; el.style.fontSize = fs + "px"; el.style.color = ink; // tipografia: px (fz devuelve px desde pt)
        el.style.borderColor = hc.on ? hc.fg : (lk?.grid || "#E1DFDD"); // un solo lado tiene ancho (izquierdo; derecho en RTL)
        const f = (v: number) => this.fmtShort(v, this.valueFormat);
        const eps = 1e-9 * Math.max(Math.abs(e.total), Math.abs(e.cmpTotal), 1);
        const sg = (d: number) => (Math.abs(d) <= eps ? "±0" : (d > 0 ? "+" : "−") + f(Math.abs(d)));
        const mk = (cls: string, txt?: string, parent: HTMLElement = el) => {
            const d = document.createElement("div"); d.className = cls; if (txt !== undefined) d.textContent = txt; parent.appendChild(d); return d;
        };
        const title = this.t("UI_Explain", "What explains the change");
        el.setAttribute("aria-label", title);
        const headRow = mk("tcsk-ex-top");
        mk("tcsk-ex-title", title, headRow);
        const dt = e.total - e.cmpTotal;
        const pc = e.cmpTotal > 0 && Math.abs(dt) > eps ? " (" + (dt > 0 ? "+" : "−") + this.pct(Math.abs(dt) / e.cmpTotal) + ")" : "";
        const sub = mk("tcsk-ex-sub");
        sub.style.color = dim;
        // Pares: el total es la suma de todas las cintas (un nodo intermedio cuenta al entrar y al salir); se dice.
        const allP = this.mode === "pairs" ? this.t("UI_ExplainAll", "All flows:") + " " : "";
        mk("tcsk-ex-line", allP + this.joinFlow([this.cmpName + " " + f(e.cmpTotal), this.measureName + " " + f(e.total)]), sub);
        const tot = mk("tcsk-ex-line tcsk-ex-total", this.t("UI_ExplainTotal", "Change:") + " " + sg(dt) + pc, sub);
        tot.style.color = ink;
        const rows: { name: string; d: number; v?: number; c?: number; link?: string; other?: boolean }[] = e.items.map(it => ({ name: it.name, d: it.d, v: it.v, c: it.c, link: it.link }));
        if (e.otherN > 0 && Math.abs(e.other) > eps)
            rows.push({ name: this.t("UI_ExplainOther", "Other flows") + " (" + e.otherN + ")", d: e.other, other: true });
        const max = Math.max(...rows.map(r => Math.abs(r.d)), eps);
        const list = mk("tcsk-ex-list");
        list.setAttribute("role", "list");
        for (const r of rows) {
            // «Other flows» no es un flujo: barra gris y raya encima (prueba Desktop 09-12: parecía uno más).
            const row = mk(r.other ? "tcsk-ex-row tcsk-ex-other" : "tcsk-ex-row", undefined, list);
            if (r.other) row.style.borderTopColor = hc.on ? hc.fg : (lk?.grid || "#E1DFDD");
            row.setAttribute("role", "listitem");
            row.setAttribute("data-d", String(r.d));
            const head = mk("tcsk-ex-head", undefined, row);
            mk("tcsk-ex-name", r.name, head);
            const tag = r.c === 0 ? " · " + this.t("UI_New", "new") : r.v === 0 ? " · " + this.t("UI_Lost", "lost") : "";
            mk("tcsk-ex-val", sg(r.d) + tag, head);
            const bar = mk("tcsk-ex-bar", undefined, row);
            const fill = mk("tcsk-ex-fill", undefined, bar);
            fill.style.width = Math.round(Math.abs(r.d) / max * 1000) / 10 + "%"; // ancho CSS, no una cifra visible
            fill.style.background = r.other ? dim : r.d >= 0 ? up : down;
            if (hc.on && r.d < 0) fill.style.background = "repeating-linear-gradient(45deg," + hc.fg + " 0 2px,transparent 2px 4px)";
            const tip = [r.name];
            if (r.c !== undefined) tip.push(this.cmpName + ": " + f(r.c), this.measureName + ": " + f(r.v));
            tip.push(this.t("UI_ExplainTotal", "Change:") + " " + sg(r.d));
            row.title = tip.join("\n");
            row.setAttribute("aria-label", tip.join(", "));
            const link = r.link;
            if (link && this.items.has(link)) {
                row.classList.add("tcsk-ex-hot");
                row.addEventListener("mouseenter", () => this.setHover(link));
                row.addEventListener("mouseleave", () => this.setHover(null));
            }
        }
        // «Copy summary»: el mismo resumen en texto, para pegarlo en un correo o en PowerPoint. Sin ExportContent.
        if (!this.canInteract) return;
        const rowTxt = (r: typeof rows[number]): string => {
            const p = r.c && r.c > 0 ? " (" + (r.d >= 0 ? "+" : "−") + this.pct(Math.abs(r.d) / r.c) + ")"
                : r.c === 0 ? " · " + this.t("UI_New", "new") : r.v === 0 ? " · " + this.t("UI_Lost", "lost") : "";
            return "• " + r.name + ": " + sg(r.d) + p;
        };
        const summary = [title + " — " + this.measureName + " vs " + this.cmpName,
            allP + this.joinFlow([this.cmpName + " " + f(e.cmpTotal), this.measureName + " " + f(e.total)]) + " · " + this.t("UI_ExplainTotal", "Change:") + " " + sg(dt) + pc]
            .concat(rows.map(rowTxt)).join("\n");
        const label = this.t("UI_CopySummary", "Copy summary");
        const btn = document.createElement("button");
        btn.type = "button"; btn.className = "tcsk-ex-copy"; btn.textContent = label;
        btn.title = label; btn.setAttribute("aria-label", label);
        btn.style.color = hc.on ? hc.fg : (lk?.series?.[0] || "#2B6CB0");
        btn.style.borderColor = btn.style.color;
        headRow.appendChild(btn);
        const box = document.createElement("textarea");
        box.className = "tcsk-ex-box"; box.readOnly = true; box.value = summary;
        box.setAttribute("aria-label", label);
        box.style.color = ink; box.style.borderColor = dim;
        box.style.display = "none";
        el.insertBefore(box, list);
        const stop = (ev: Event) => ev.stopPropagation();
        for (const t of ["click", "pointerdown", "mousedown", "contextmenu"]) { btn.addEventListener(t, stop); box.addEventListener(t, stop); }
        btn.addEventListener("click", () => {
            box.style.display = "block"; box.focus(); box.select();
            let ok = false;
            try { ok = document.execCommand("copy"); } catch { ok = false; }
            // Si Power BI no deja copiar, el texto se queda a la vista y seleccionado para Ctrl+C.
            if (ok) box.style.display = "none";
            btn.textContent = ok ? this.t("UI_Copied", "Copied") : this.t("UI_CopyManual", "Press Ctrl+C");
            window.setTimeout(() => { if (btn.isConnected) btn.textContent = label; }, 2500);
        });
    }

    private renderStamp(): void {
        const stamp: string = TEST_STAMP;
        this.stampEl.style.display = stamp ? "block" : "none";
        this.stampEl.textContent = stamp ? "[" + stamp + "]" : "";
    }

    /** Total de cada columna (solo nodos reales): base del «% de la etapa» y de las cabeceras. */
    private colTotals(m: Model = this.model): number[] {
        const tot = new Array(m.ncol).fill(0);
        for (const nd of m.nodes) tot[nd.col] += nd.size;
        return tot;
    }


    private nodeLines(nd: MNode, colTot: number[], content: string, m: Model = this.model): [string, string] {
        const fmt = this.nodeFmt.get(nd.key);
        const v = this.fmtShort(nd.size, fmt);
        const share = colTot[nd.col] > 0 ? nd.size / colTot[nd.col] : 0;
        if (content === "name") return [nd.name, ""];
        const tag = this.cmpTag(nd.size, nd.cmp, fmt);
        const vt = tag ? v + " · " + tag : v;
        if (content === "value") return [nd.name, vt];
        // Único nodo de su columna: el % siempre sería 100 % y no dice nada (prueba Desktop 07-12, Devoluciones).
        const alone = m.nodes.reduce((n, x) => n + (x.col === nd.col ? 1 : 0), 0) <= 1;
        // Cuota no nula que redondea a 0 %: «<1 %» (un 0 % junto a un nodo visible parece un error).
        const pc = share > 0 && share < 0.005 ? "<" + this.pct(0.01) : this.pct(share);
        return [nd.name, alone ? vt : v + " · " + pc + (tag ? " · " + tag : "")];
    }

    private render(s: Settings, W: number, H: number): void {
        this.clearSvg();
        this.drawNotes = [];
        this.nWide = 0;
        this.dotHits = []; this.dotGrid.clear(); this.dotHoverRep = -1;
        if (this.dotOver) this.drawNotes.push(this.t("UI_DotOver", "Dot flow off (over 5,000 entities):") + " " + this.fmtFull(this.dotOver, "#,0"));
        else if (this.dotLinks && this.panels.length) this.drawNotes.push(this.t("UI_DotPanels", "Dot flow is not drawn with small multiples."));
        this.svg.setAttribute("width", String(W));
        this.svg.setAttribute("height", String(H));
        // Orden guardado: Custom (arrastre) o Lock layout. Al encender Lock layout se guarda el orden que se ve en ese momento.
        const useSaved = s.nodeOrder === "custom" || s.lockLayout;
        const relock = s.lockLayout && s.nodeOrder !== "custom" &&
            (this.prevLock === false || (this.prevOrder !== null && this.prevOrder !== s.nodeOrder));
        const saved = useSaved && !relock ? this.savedKeys(s) : null;
        this.prevLock = s.lockLayout;
        this.prevOrder = s.nodeOrder;
        if (!this.panels.length) {
            const lay = this.renderOne(s, this.svg, W, H, this.model, this.tier, { saved, single: true });
            this.lay = lay;
            if (useSaved && (!saved || !saved.length)) this.storeOrder(this.orderOf(lay), true);
        } else this.renderPanels(s, W, H, saved, useSaved);
        if (this.nWide) this.drawNotes.push(this.t("UI_Widened", "Flows drawn wider than their value:") + " " + this.nWide);
    }

    /**
     * Small multiples (SPEC §7): rejilla de paneles con el mismo orden de nodos (el del diagrama con todas las filas) y los
     * mismos colores; escala común por defecto (el mismo grosor es el mismo valor en todos). Sin arrastre ni botones de
     * agrupar dentro de los paneles: el orden y el plegado se deciden en el diagrama sin paneles.
     */
    private renderPanels(s: Settings, W: number, H: number, saved: string[] | null, useSaved: boolean): void {
        const P = this.panels, n = P.length;
        const hc = this.hc();
        const gap = clamp(s.smGap, 0, 60);
        const autoCols = Math.max(1, Math.round(Math.sqrt(n * (W / Math.max(1, H)))));
        const cols = Math.max(1, Math.min(n, s.smCols > 0 ? Math.round(s.smCols) : autoCols));
        const rows = Math.ceil(n / cols);
        const cw = Math.max(40, (W - gap * (cols - 1)) / cols), ch = Math.max(40, (H - gap * (rows - 1)) / rows);
        const tf = this.fz(s.smTitleSize), tfam = this.fam(s.smTitleFontFamily);
        const th = Math.ceil(tf * 1.3) + 4;
        const ph = Math.max(30, ch - th);
        // Texto que encoge con el panel (norma 20-11), no con el visual entero (prueba Desktop 08-12: letra de página
        // completa en paneles pequeños). El título se queda con la escala del visual.
        const sc0 = this.sc;
        this.sc = clamp(Math.min(cw / 760, ph / 440), 0.6, 1);
        try {
        const tier: Tier = cw < 420 || ph < 260 ? "s" : (cw >= 900 && ph >= 500 ? "l" : "m");
        // Orden común: el del diagrama con todas las filas, con el orden guardado si lo hay.
        const ulay = this.renderOne(s, null, cw, ph, this.model, tier, { saved, single: false, dry: true });
        if (useSaved && (!saved || !saved.length)) this.storeOrder(this.orderOf(ulay), true);
        const order = this.orderOf(ulay);
        const savedOf = (p: Panel) => order.map(k => p.pfx + k);
        let k: number | undefined;
        if (s.smScale !== "independent") {
            const ks = P.filter(p => p.model.links.length).map(p => this.renderOne(s, null, cw, ph, p.model, tier, { saved: savedOf(p), single: false, dry: true }).k).filter(x => x > 0);
            if (ks.length) k = Math.min(...ks);
        }
        const ink = s.smTitleColor || this.inkMain();
        P.forEach((p, pi) => {
            const x = (pi % cols) * (cw + gap), y = Math.floor(pi / cols) * (ch + gap);
            const g = this.el("g", { class: "tcsk-panel", "data-panel": pi, transform: `translate(${x.toFixed(1)},${y.toFixed(1)})` }, this.svg);
            const fillP = this.panelFill();
            if (fillP || s.smBorder) this.el("rect", { x: 0.5, y: 0.5, width: (cw - 1).toFixed(1), height: (ch - 1).toFixed(1), rx: 4,
                fill: hc.on ? hc.bg : (fillP || "none"), stroke: s.smBorder ? (hc.on ? hc.fg : s.smBorderColor) : "none", "stroke-width": 1, "pointer-events": "none" }, g);
            this.subSelectable(g, "smallMultiples", this.t("Obj_smallMultiples", "Small multiples"), powerbi.visuals.SubSelectionStylesType.Shape);
            const pad = s.smBorder || fillP ? 6 : 2;
            const title = this.el("text", { x: s.smTitleAlign === "center" ? (cw / 2).toFixed(1) : pad, y: (2 + tf).toFixed(1), "text-anchor": s.smTitleAlign === "center" ? "middle" : "start",
                "font-size": tf, "font-family": tfam, "font-weight": s.smTitleBold ? 600 : 400, fill: hc.on ? hc.fg : ink, class: "tcsk-ptitle" }, g);
            // Nunca «…»: si no cabe, se acorta por palabras y el nombre completo queda en el title.
            let txt = p.name;
            const room = cw - pad * 2;
            while (txt.length > 1 && this.tw(txt, tf, tfam, s.smTitleBold) * 1.06 > room) txt = txt.slice(0, txt.lastIndexOf(" ") > 0 ? txt.lastIndexOf(" ") : txt.length - 1);
            title.textContent = txt;
            const tt = this.el("title", {}, title); tt.textContent = p.name;
            const inner = this.el("g", { transform: `translate(0,${th})` }, g);
            p.lay = p.model.links.length ? this.renderOne(s, inner, cw, ph, p.model, tier, { saved: savedOf(p), single: false, k }) : null;
        });
        } finally { this.sc = sc0; }
        if (this.panelTotal > n) this.drawNotes.push(this.isPreview()
            ? this.t("UI_PreviewPanels", "Pro preview: first {0} of {1} panels.").replace("{0}", String(n)).replace("{1}", String(this.panelTotal))
            : this.t("UI_PanelsShown", "Panels shown: {0} of {1}").replace("{0}", String(n)).replace("{1}", String(this.panelTotal)));
        if (s.smScale === "independent") this.drawNotes.push(this.t("UI_OwnScale", "Each panel has its own scale"));
    }

    /** Un diagrama en `parent` (el SVG o un panel). dry: solo el layout, sin dibujar (escala y orden comunes). */
    private renderOne(s: Settings, parent: SVGElement | null, W: number, H: number, m: Model, tier: Tier,
                      o: { saved: string[] | null; single: boolean; k?: number; dry?: boolean }): LayoutOut {
        const hc = this.hc();
        const lab = this.fz(s.labelFontSize);
        const fam = this.fam(s.labelFontFamily);
        const lineH = Math.ceil(lab * 1.25);
        const colTot = this.colTotals(m);
        const ink = this.inkMain(), dim = this.inkDim();
        const last = m.ncol - 1;

        // ── Cabeceras de etapa (oculta en pequeño): nombre · total; a página completa, + % sobre la primera etapa ──
        const headOn = s.headers && tier !== "s" && this.colNames.some(x => !!x);
        let top = 3;
        if (headOn) top += lineH + 6;
        let bottom = 3;

        // ── Etiquetas de nodo: se miden antes para reservar los márgenes (primera etapa a la izquierda, última a la derecha) ──
        const twoLines = tier !== "s" && s.labelContent !== "name";
        // Ancho con un 6 % + 2 px de margen: la fuente que pinta el SVG puede salir algo más ancha que la medida del canvas
        // (prueba Desktop 07-12: «3,49K · 30» recortado en el borde derecho).
        const safeW = (w: number) => w * 1.06 + 2;
        const nb = s.nameBold;
        // Nombre que no cabe en una línea: se parte en dos por el espacio o guion que deja la línea más larga lo más corta
        // posible (nombres largos en alemán o finés a tamaño de informe; antes la etiqueta desaparecía). Nunca «…».
        const fitName = (a: string, maxW: number): string[] | null => {
            if (safeW(this.tw(a, lab, fam, nb)) <= maxW) return [a];
            let best: string[] | null = null, bestW = Infinity;
            for (let k = 1; k < a.length; k++) {
                const ch = a[k - 1];
                if (ch !== " " && ch !== "-" && ch !== "/") continue;
                const l1 = a.slice(0, k).trim(), l2 = a.slice(k).trim();
                if (!l1 || !l2) continue;
                const w = Math.max(safeW(this.tw(l1, lab, fam, nb)), safeW(this.tw(l2, lab, fam, nb)));
                if (w < bestW) { bestW = w; best = [l1, l2]; }
            }
            return best && bestW <= maxW ? best : null;
        };
        const cap = W * (tier === "s" ? 0.3 : 0.26);
        const labelW = (nd: MNode) => {
            const [a, b] = this.nodeLines(nd, colTot, s.labelContent, m);
            const f = fitName(a, cap - 8);
            if (!f) return Infinity;
            const wb = twoLines && b ? safeW(this.tw(b, lab, fam, s.labelBold)) : 0;
            return Math.max(...f.map(x => safeW(this.tw(x, lab, fam, nb))), wb + 8 <= cap ? wb : 0);
        };
        let left = 4, right = 4;
        if (s.labels) {
            const lw = m.nodes.filter(nd => nd.col === 0 && last > 0).map(labelW).filter(w => w + 8 <= cap);
            const rw = m.nodes.filter(nd => nd.col === last).map(labelW).filter(w => w + 8 <= cap);
            if (lw.length) left += Math.max(...lw) + 6;
            if (rw.length) right += Math.max(...rw) + 6;
        }
        const nodeW = s.nodeWidth > 0 ? clamp(s.nodeWidth, 2, 40) : (tier === "s" ? 7 : tier === "m" ? 12 : 14);
        const gap = s.nodeGap > 0 ? clamp(s.nodeGap, 1, 60) : (tier === "s" ? 4 : tier === "m" ? 10 : 14);
        const area: Rect = { x: left, y: top, w: Math.max(20, W - left - right), h: Math.max(20, H - top - bottom) };
        const lay = layout(
            m.nodes.map(nd => ({ key: nd.key, col: nd.col, size: nd.size, first: nd.first, name: nd.name })),
            m.links.map(l => ({ key: l.key, s: l.s, t: l.t, value: l.value, back: l.back, self: l.self })),
            area, { order: s.nodeOrder, nodeW, gap, lanePad: 4, saved: o.saved, k: o.k, bundle: s.flowBundle });
        if (o.dry || !parent) return lay;

        // ── Cintas ──
        const flowsG = this.el("g", { class: "tcsk-flows" }, parent);
        this.subSelectable(flowsG, "flows", this.t("Obj_flows", "Flows"), powerbi.visuals.SubSelectionStylesType.Shape);
        const op = clamp(s.flowOpacity, 5, 100) / 100;
        const curv = clamp(s.flowCurv, 0, 100) / 100 * 0.5 + 0.05;
        const hlOn = m.hasHl;
        const arrows = s.arrows;
        const geomBy = new Map(lay.links.map(g => [g.key, g] as [string, typeof lay.links[0]]));
        const minW = clamp(s.flowMinWidth, 0, 20);
        let nWide = 0;
        const nodeY = (k: string) => { const n = lay.nodes.get(k); return n ? n.y : 0; };
        for (const l of m.links) {
            const g0 = geomBy.get(l.key);
            if (!g0) continue;
            // Ancho mínimo (SPEC §2): solo de dibujo, centrado en su banda, con trazo discontinuo; la escala no cambia.
            const wide = minW > 0 && g0.th < minW;
            if (wide) nWide++;
            const g = wide ? { ...g0, th: minW, stops: g0.stops.map(p => ({ x: p.x, y: p.y - (minW - g0.th) / 2 })),
                back: g0.back ? { ...g0.back, y0: g0.back.y0 - (minW - g0.th) / 2, y1: g0.back.y1 - (minW - g0.th) / 2, lane: g0.back.lane - (minW - g0.th) / 2 } : null } : g0;
            const color = this.linkColors.get(l.key);
            const grp = this.el("g", { "data-item": "l:" + l.key, class: "tcsk-flow" }, flowsG);
            const baseOp = hc.on ? 0.25 : (hlOn ? op * 0.4 : op);
            if (g.back) {
                const bp = backPath(g.back, g.th);
                this.el("path", { d: bp.d, fill: "none", stroke: color, "stroke-width": Math.max(0.5, bp.w).toFixed(2), "stroke-opacity": baseOp, "data-op": baseOp, class: "tcsk-rib" }, grp);
                if (hlOn && l.hl > 0) {
                    const hp = backPath(g.back, g.th, l.hl / l.value);
                    this.el("path", { d: hp.d, fill: "none", stroke: color, "stroke-width": Math.max(0.5, hp.w).toFixed(2), "stroke-opacity": Math.min(1, op * 1.6), "pointer-events": "none" }, grp);
                }
                if (arrows !== "off") this.arrow(grp, g.back.x1, g.back.y1 + g.th / 2, g.th, hc.on ? hc.fg : dim);
            } else {
                const bands = hc.on ? null : this.linkBands.get(l.key);
                if (bands) {
                    // Franjas en el orden vertical de su nodo, con el grosor de cada parte dentro de la cinta.
                    let off = 0;
                    for (const b of bands.slice().sort((x, y) => nodeY(x.node) - nodeY(y.node))) {
                        const th = g.th * b.v;
                        this.el("path", { d: ribbonPath(g.stops.map(p => ({ x: p.x, y: p.y + off })), th, curv), fill: this.colors.get(b.node) || color,
                            "fill-opacity": baseOp, "data-op": baseOp, class: "tcsk-rib" }, grp);
                        off += th;
                    }
                } else {
                    const d = ribbonPath(g.stops, g.th, curv);
                    this.el("path", { d, fill: color, "fill-opacity": baseOp, "data-op": baseOp, class: "tcsk-rib",
                        stroke: hc.on ? hc.fg : "none", "stroke-width": hc.on ? 1 : 0 }, grp);
                }
                if (wide) this.el("path", { d: ribbonPath(g.stops, g.th, curv), fill: "none", stroke: hc.on ? hc.fg : color, "stroke-width": 1,
                    "stroke-dasharray": "3 2", "stroke-opacity": 0.9, "pointer-events": "none", class: "tcsk-wide" }, grp);
                // Comparison (Pro): marca al final de la cinta, junto al destino, con el grosor que tendría la comparación en la
                // misma escala y centrada en la cinta (como el objetivo de un bullet). Más alta que la cinta = ha bajado; más
                // baja = ha subido. Un contorno a lo largo de toda la cinta llenaba el diagrama de líneas cruzadas (sim 08-12).
                // Sin comparación (nueva): sin marca.
                if (this.cmpName && s.cmpGhost && l.cmp > 0 && l.value > 0) {
                    const gth = Math.max(1, l.cmp * (g0.th / l.value));
                    const st = g.stops[g.stops.length - 1];
                    const cyM = st.y + g.th / 2;
                    this.el("rect", { x: (st.x - CMP_MARK - 1).toFixed(2), y: (cyM - gth / 2).toFixed(2), width: CMP_MARK, height: gth.toFixed(2),
                        fill: hc.on ? hc.fg : (hexToRgb(s.cmpColor || "") ? s.cmpColor : ink), "fill-opacity": 0.85, "pointer-events": "none", class: "tcsk-ghost" }, grp);
                }
                if (hlOn && l.hl > 0) {
                    this.el("path", { d: ribbonPath(g.stops, g.th, curv, Math.min(1, l.hl / l.value)), fill: color, "fill-opacity": Math.min(1, op * 1.6), "pointer-events": "none" }, grp);
                }
                if (arrows === "always") {
                    const st = g.stops[g.stops.length - 1];
                    this.arrow(grp, st.x, st.y + g.th / 2, g.th, hc.on ? hc.fg : dim);
                }
            }
            this.wireItem(grp, "l:" + l.key);
        }
        this.nWide += nWide;
        if (o.single && this.dotLinks) this.drawDots(flowsG, m, lay, curv, hc);

        // ── Nodos ──
        const nodesG = this.el("g", { class: "tcsk-nodes" }, parent);
        this.subSelectable(nodesG, "nodes", this.t("Obj_nodes", "Nodes"), powerbi.visuals.SubSelectionStylesType.Shape);
        const rx = s.nodeShape === "capsule" ? nodeW / 2 : s.nodeShape === "rounded" ? Math.min(4, nodeW / 2) : 1;
        const byCol: LNode[][] = Array.from({ length: m.ncol }, () => []);
        // Orden Custom: arrastre vertical dentro de la columna, solo editando (el autor fija el orden para todos).
        const canDrag = o.single && s.nodeOrder === "custom" && this.isEditing() && this.canInteract && !this.formatMode;
        const gByKey = new Map<string, SVGGElement>();
        lay.nodes.forEach(n => { if (!n.dummy) byCol[n.col].push(n); });
        byCol.forEach(list => list.sort((a, b) => a.y - b.y));
        byCol.forEach((list, ci) => list.forEach((ln, ri) => {
            const nd = m.byKey.get(ln.key);
            const color = this.colors.get(nd.key);
            const g = this.el("g", { "data-item": "n:" + nd.key, "data-ci": ci, "data-ri": ri, "data-pi": parent.closest?.(".tcsk-panel")?.getAttribute("data-panel") ?? "", role: "option", tabindex: "-1", class: "tcsk-node" }, nodesG);
            gByKey.set(nd.key, g);
            const h = Math.max(ln.h, 0.5);
            this.el("rect", { x: ln.x.toFixed(2), y: ln.y.toFixed(2), width: ln.w.toFixed(2), height: h.toFixed(2), rx: Math.min(rx, h / 2).toFixed(2),
                fill: color, "fill-opacity": hlOn ? 0.35 : 1, class: "tcsk-hit", stroke: hc.on ? hc.bg : "none", "stroke-width": hc.on ? 1 : 0 }, g);
            if (hlOn) {
                const hv = Math.max(nd.hlIn, nd.hlOut, nd.hlThru);
                const hh = nd.size > 0 ? ln.h * Math.min(1, hv / nd.size) : 0;
                if (hh > 0) this.el("rect", { x: ln.x.toFixed(2), y: ln.y.toFixed(2), width: ln.w.toFixed(2), height: hh.toFixed(2), rx: Math.min(rx, hh / 2).toFixed(2), fill: color, "pointer-events": "none" }, g);
            }
            // Hit area mínima para nodos muy finos (clic y hover posibles sin engordar el dibujo).
            if (ln.h < 6) this.el("rect", { x: ln.x.toFixed(2), y: (ln.y + ln.h / 2 - 3).toFixed(2), width: ln.w.toFixed(2), height: 6, fill: "transparent" }, g);
            if (canDrag) this.wireDrag(g, nd.key, ci, byCol);
            const [a, b] = this.nodeLines(nd, colTot, s.labelContent, m);
            g.setAttribute("aria-label", a + ", " + this.fmtFull(nd.size, this.nodeFmt.get(nd.key)) + (b && s.labelContent === "all" ? ", " + b.split(" · ")[1] : ""));
            this.wireItem(g, "n:" + nd.key);
        }));
        if (!this.formatMode && o.single) this.drawBadges(nodesG, gByKey, lay, m.ncol - 1);

        // ── Etiquetas de nodo: dos líneas fuera del nodo; nunca «…». Si chocan se desplazan (con línea guía) antes de
        // reducirse a una línea, y solo se quitan si ni así caben (prueba Desktop 07-12: Gastos financieros sin nombre).
        // Las etiquetas son zona sensible de su nodo: tooltip, clic y menú también sobre el nombre y las cifras.
        const labG = this.el("g", { class: "tcsk-labels" }, parent);
        this.subSelectable(labG, "labels", this.t("Obj_labels", "Labels"), powerbi.visuals.SubSelectionStylesType.Text);
        if (s.labels) {
            const colSpan = m.ncol > 1 ? (lay.colX[1] - lay.colX[0]) - nodeW : W;
            const yMin = area.y - 2, yMax = H;
            byCol.forEach((list, ci) => {
                // En pequeño, solo la primera y la última etapa.
                if (tier === "s" && ci !== 0 && ci !== last) return;
                const side = ci === 0 && last > 0 ? "left" : "right";
                const room = side === "left" ? left - 8 : ci === last ? right - 8 : colSpan - 10;
                type Lab = { ln: LNode; nd: MNode; names: string[]; b: string; info: boolean; lines: number; y0: number };
                const labs: Lab[] = [];
                for (const ln of list) {
                    const nd = m.byKey.get(ln.key);
                    const [a, b] = this.nodeLines(nd, colTot, s.labelContent, m);
                    const names = fitName(a, room);
                    if (!names) continue;
                    const info = twoLines && !!b && safeW(this.tw(b, lab, fam, s.labelBold)) <= room;
                    labs.push({ ln, nd, names, b, info, lines: names.length + (info ? 1 : 0), y0: 0 });
                }
                // Si no caben todas apiladas, primero se quita la línea de cifras en los nodos pequeños, después las etiquetas
                // más pequeñas.
                const need = () => labs.reduce((t, x) => t + x.lines * lineH + 1, 0);
                const bySize = labs.slice().sort((x, y) => x.nd.size - y.nd.size);
                for (const x of bySize) { if (need() <= yMax - yMin) break; if (x.info) { x.info = false; x.lines--; } }
                while (labs.length && need() > yMax - yMin) {
                    const smallest = labs.reduce((p, x) => (x.nd.size < p.nd.size ? x : p));
                    labs.splice(labs.indexOf(smallest), 1);
                }
                // Colocación: centradas en su nodo; pasada hacia abajo sin solapes y pasada hacia arriba contra el borde.
                labs.forEach(x => { x.y0 = x.ln.y + x.ln.h / 2 - (x.lines * lineH) / 2; });
                let prev = yMin;
                for (const x of labs) { x.y0 = Math.max(x.y0, prev); prev = x.y0 + x.lines * lineH + 1; }
                let next = yMax;
                for (let k = labs.length - 1; k >= 0; k--) { const x = labs[k]; x.y0 = Math.min(x.y0, next - x.lines * lineH); next = x.y0 - 1; }
                for (const x of labs) {
                    const { ln, nd } = x;
                    const g = this.el("g", { class: "tcsk-label", "data-label": nd.key }, labG);
                    // Etiqueta de una etapa intermedia: queda dentro del diagrama, encima de las cintas que salen del nodo. Nombre y
                    // cifras en el mismo color que las etiquetas de flujo (blanco o negro según la cinta; prueba Desktop 08-12).
                    let cName = ink, cInfo = dim, ul = "";
                    if (ci > 0 && ci < last) {
                        const out = m.links.filter(l => l.s === nd.key && !l.back).sort((p, q) => q.value - p.value)[0];
                        ul = out ? out.key : "1";
                        const under = mixHex((out && this.linkColors.get(out.key)) || this.colors.get(nd.key) || this.pageBg(), this.pageBg(), hlOn ? op * 0.4 : op);
                        cName = cInfo = hc.on ? hc.fg : readableInk(s.labelColor, under);
                    }
                    const edge = side === "left" ? ln.x : ln.x + ln.w;
                    const x0 = side === "left" ? edge - 5 : edge + 5;
                    const anchor = side === "left" ? "end" : "start";
                    const cyN = ln.y + ln.h / 2, cyL = x.y0 + (x.lines * lineH) / 2;
                    // Desplazada fuera de la altura del nodo: línea guía corta del nodo al texto.
                    if (Math.abs(cyL - cyN) > ln.h / 2 + 1) {
                        const xg = side === "left" ? edge - 4 : edge + 4;
                        this.el("path", { d: `M${edge.toFixed(1)},${cyN.toFixed(1)} L${xg.toFixed(1)},${cyL.toFixed(1)}`, fill: "none", stroke: dim,
                            "stroke-width": 0.75, "stroke-opacity": 0.8, "pointer-events": "none" }, g);
                    }
                    x.names.forEach((nm, k) => {
                        const t1 = this.el("text", { x: x0.toFixed(1), y: (x.y0 + k * lineH + lab * 0.95).toFixed(1), "text-anchor": anchor, "font-size": lab, "font-family": fam,
                            "font-weight": nb ? 600 : 400, fill: cName }, g);
                        if (ul) t1.setAttribute("data-ul", ul);
                        t1.textContent = nm;
                    });
                    if (x.info) {
                        const t2 = this.el("text", { x: x0.toFixed(1), y: (x.y0 + x.names.length * lineH + lab * 0.95).toFixed(1), "text-anchor": anchor, "font-size": lab, "font-family": fam,
                            "font-weight": s.labelBold ? 600 : 400, fill: cInfo }, g);
                        if (ul) t2.setAttribute("data-ul", ul);
                        t2.textContent = x.b;
                    }
                    // Zona sensible: un rectángulo transparente del tamaño del texto (el texto solo responde sobre los trazos).
                    const wMax = Math.max(...x.names.map(nm => this.tw(nm, lab, fam, nb)), x.info ? this.tw(x.b, lab, fam, s.labelBold) : 0);
                    this.el("rect", { x: (side === "left" ? x0 - wMax : x0).toFixed(1), y: x.y0.toFixed(1), width: wMax.toFixed(1), height: (x.lines * lineH).toFixed(1),
                        fill: "transparent", class: "tcsk-labhit" }, g);
                    if (!this.formatMode) this.wireItem(g, "n:" + nd.key);
                }
            });
        }

        // ── Etiquetas de flujo: junto al destino, dentro de la banda (allí las cintas llegan apiladas y no se cruzan; en el
        // centro se amontonaban, prueba Desktop 07-12). Regla de cabida: cabe en el grosor y en medio tramo; nunca «…» ──
        if (s.flowLabels && tier !== "s") {
            const fG = this.el("g", { class: "tcsk-flowlabels", "pointer-events": "none" }, parent);
            const total = colTot[0] || 1;
            const placed: Rect[] = [];
            const fl = lab;
            const bgc = this.pageBg();
            const cands = m.links.filter(l => !l.back && !l.self).sort((a, b) => b.value - a.value);
            for (const l of cands) {
                if (tier === "m" && l.value / total < 0.08) continue;
                const g = geomBy.get(l.key);
                if (!g || g.stops.length < 2 || g.th < fl * 1.1) continue;
                const a = g.stops[g.stops.length - 2], b = g.stops[g.stops.length - 1];
                const sn = m.byKey.get(l.s);
                const v = this.fmtShort(l.value, this.fmtOfRowsCached(l));
                let txt = s.flowContent === "both" && sn.outV > 0 ? v + " · " + this.pct(l.value / sn.outV) : v;
                const tag = this.cmpTag(l.value, l.cmp, this.fmtOfRowsCached(l));
                if (tag) txt += " · " + tag;
                const w = this.tw(txt, fl, fam, s.labelBold) * 1.06 + 2;
                if (w + 8 > (b.x - a.x) / 2) continue;
                const xr = b.x - 4 - (this.cmpName && s.cmpGhost ? CMP_MARK + 2 : 0), cyL = b.y + g.th / 2;
                const r: Rect = { x: xr - w - 3, y: cyL - fl * 0.65, w: w + 6, h: fl * 1.3 };
                if (placed.some(p => p.x < r.x + r.w && r.x < p.x + p.w && p.y < r.y + r.h && r.y < p.y + p.h)) continue;
                placed.push(r);
                // Sin reborde (prueba Desktop 08-12: el halo blanco o negro ensuciaba los números). El texto se pinta en
                // blanco o negro según el color de la cinta sobre el fondo; el color elegido en Labels, si se lee bien ahí.
                const under = mixHex(this.linkColors.get(l.key) || bgc, bgc, hlOn ? op * 0.4 : op);
                const fill = hc.on ? hc.fg : readableInk(s.labelColor, under);
                const t = this.el("text", { x: xr.toFixed(1), y: (cyL + fl * 0.35).toFixed(1), "text-anchor": "end", "font-size": fl, "font-family": fam,
                    "font-weight": s.labelBold ? 600 : 400, fill, class: "tcsk-flowlabel", "data-ul": l.key }, fG);
                t.textContent = txt;
            }
        }

        // ── Cabeceras ──
        if (headOn) {
            const hG = this.el("g", { class: "tcsk-headers" }, parent);
            const hf = lab;
            const totals = this.mode !== "pairs";
            const items: { ci: number; txtFull: string; txtShort: string; x: number; anchor: string }[] = [];
            for (let ci = 0; ci < m.ncol; ci++) {
                const name = this.mode === "pairs" ? (ci === 0 ? this.colNames[0] : ci === last ? this.colNames[1] : "") : (this.colNames[ci] || "");
                if (!name) continue;
                let full = name;
                if (totals && colTot[ci] > 0) {
                    full += " · " + this.fmtShort(colTot[ci], this.valueFormat);
                    if (tier === "l" && this.mode === "stages" && ci > 0 && colTot[0] > 0 && Math.abs(colTot[ci] - colTot[0]) > 1e-9 * colTot[0])
                        full += " · " + this.pct(colTot[ci] / colTot[0]);
                }
                const x = ci === 0 && last > 0 ? lay.colX[ci] + nodeW : ci === last && last > 0 ? lay.colX[ci] : lay.colX[ci] + nodeW / 2;
                items.push({ ci, txtFull: full, txtShort: name, x, anchor: ci === 0 && last > 0 ? "end" : ci === last && last > 0 ? "start" : "middle" });
            }
            // Cada cabecera se desplaza contra los bordes del visual si no cabe en su sitio; se pinta siempre anclada al inicio.
            const boxes = (useFull: boolean) => items.map(it => {
                const w = this.tw(useFull ? it.txtFull : it.txtShort, hf, fam, s.headerBold) * 1.06 + 2;
                let x0 = it.anchor === "end" ? it.x - w : it.anchor === "start" ? it.x : it.x - w / 2;
                x0 = Math.max(2, Math.min(x0, W - w - 2));
                return { x0, x1: x0 + w };
            });
            const fits = (bx: { x0: number; x1: number }[]) => bx.every((b, i) => b.x0 >= 0 && b.x1 <= W && (i === 0 || b.x0 > bx[i - 1].x1 + 8));
            const bFull = boxes(true), bShort = boxes(false);
            const useFull = fits(bFull) ? true : fits(bShort) ? false : null;
            if (useFull !== null) {
                const bx = useFull ? bFull : bShort;
                for (const [ix, it] of items.entries()) {
                    const t = this.el("text", { x: bx[ix].x0.toFixed(1), y: (3 + hf).toFixed(1), "text-anchor": "start", "font-size": hf, "font-family": fam, "font-weight": s.headerBold ? 600 : 400,
                        fill: dim, "data-head": it.ci, class: "tcsk-head" }, hG);
                    t.textContent = useFull ? it.txtFull : it.txtShort;
                    t.addEventListener("click", (e) => {
                        if (this.formatMode) return;
                        e.stopPropagation();
                        const keys = m.nodes.filter(nd => nd.col === it.ci).map(nd => "n:" + nd.key);
                        this.selectKeys(keys, e.ctrlKey || e.metaKey);
                    });
                }
            }
        }
        return lay;
    }

    // ── Agrupar y plegar (NET07/08) ───────────────────────────────────────────

    /**
     * Botones sobre los nodos: «+» en un grupo o una rama plegada (siempre visibles), «−» en el miembro más alto de un grupo
     * desplegado, y «‹» al pasar el ratón por un nodo de etapas que tiene etapas detrás (Collapse downstream).
     */
    private drawBadges(nodesG: SVGGElement, gByKey: Map<string, SVGGElement>, lay: LayoutOut, last: number): void {
        const grp = this.grp, m = this.model;
        if (!grp || !m) return;
        const ink = this.inkDim(), bg = this.pageBg();
        const badge = (parent: SVGGElement, cx: number, cy: number, sym: string, title: string, act: () => void, hover: boolean) => {
            const b = this.el("g", { class: "tcsk-badge" + (hover ? " tcsk-badge-h" : ""), role: "button", tabindex: "-1", "aria-label": title }, parent);
            const r = 6.5;
            this.el("circle", { cx: cx.toFixed(1), cy: cy.toFixed(1), r, fill: bg, stroke: ink, "stroke-width": 1 }, b);
            const f = (v: number) => v.toFixed(1);
            const d = sym === "+" ? `M${f(cx - 3.5)},${f(cy)} H${f(cx + 3.5)} M${f(cx)},${f(cy - 3.5)} V${f(cy + 3.5)}`
                : sym === "-" ? `M${f(cx - 3.5)},${f(cy)} H${f(cx + 3.5)}`
                : `M${f(cx + 1.5)},${f(cy - 3)} L${f(cx - 1.5)},${f(cy)} L${f(cx + 1.5)},${f(cy + 3)}`;
            this.el("path", { d, fill: "none", stroke: ink, "stroke-width": 1.4, "stroke-linecap": "round", "pointer-events": "none" }, b);
            const tt = this.el("title", {}, b);
            tt.textContent = title;
            b.addEventListener("pointerdown", e => e.stopPropagation());
            b.addEventListener("click", e => { e.stopPropagation(); if (!this.formatMode) act(); });
        };
        const center = (k: string) => { const n = lay.nodes.get(k); return n ? { x: n.x + n.w / 2, y: n.y + n.h / 2, top: n.y } : null; };
        grp.groups.forEach((g, key) => {
            const c = center(key);
            if (c && g.members.length <= MAX_EXPAND) badge(nodesG, c.x, c.y, "+", this.t("UI_Expand", "Expand") + " (" + g.members.length + ")", () => this.regroup(() => this.expandedGroups.add(g.id)), false);
        });
        grp.from.forEach((target, key) => {
            const c = center(key);
            if (c) badge(nodesG, c.x, c.y, "+", this.t("UI_ExpandDown", "Expand branch"), () => this.regroup(() => this.collapsedDown.delete(target)), false);
        });
        grp.expandedMembers.forEach((members, id) => {
            const tops = members.map(k => ({ k, c: center(k) })).filter(x => x.c).sort((a, b) => a.c.top - b.c.top);
            if (tops.length) badge(nodesG, tops[0].c.x, tops[0].c.y, "-", this.t("UI_Regroup", "Group small nodes again"), () => this.regroup(() => this.expandedGroups.delete(id)), false);
        });
        if (this.mode === "stages") {
            for (const nd of m.nodes) {
                if (nd.col >= last || grp.from.has(nd.key) || grp.groups.has(nd.key) || nd.outV <= 0) continue;
                const g = gByKey.get(nd.key), c = center(nd.key);
                // Encima del nodo, tocando su borde: fuera de la barra (el clic en la barra sigue seleccionando).
                if (g && c) badge(g, c.x, c.top - 5.5, "<", this.t("UI_CollapseDown", "Collapse downstream"), () => this.regroup(() => this.collapsedDown.add(nd.key)), true);
            }
        }
    }

    /** Cambia el estado de agrupar/plegar y repinta sin eventos de render (como hover o licencia). */
    private regroup(change: () => void): void {
        change();
        // Guardar solo editando (como storeOrder): en lectura se pliega y despliega sin tocar el informe.
        if (this.s.groupRemember && this.isEditing()) {
            const json = JSON.stringify({ e: Array.from(this.expandedGroups), c: Array.from(this.collapsedDown) });
            if (this.stateWritten.size > 50) this.stateWritten.clear();
            this.stateWritten.add(json);
            if (this.stateTimer !== null) window.clearTimeout(this.stateTimer);
            this.stateTimer = window.setTimeout(() => {
                this.stateTimer = null;
                if (!this.destroyed) this.host.persistProperties({ merge: [{ objectName: "clustering", selector: null as any, properties: { state: json } }] });
            }, 250);
        }
        this.host.tooltipService.hide({ immediately: true, isTouchEvent: false });
        this.readData();
        this.draw();
    }

    /** Teclado: «+» despliega un grupo o una rama; «−» vuelve a agrupar o pliega lo que viene después. */
    private toggleKey(key: string, expand: boolean): boolean {
        const grp = this.grp, m = this.model;
        if (!grp || !m) return false;
        if (expand) {
            const g = grp.groups.get(key);
            if (g) { if (g.members.length > MAX_EXPAND) return false; this.regroup(() => this.expandedGroups.add(g.id)); return true; }
            const t = grp.from.get(key);
            if (t) { this.regroup(() => this.collapsedDown.delete(t)); return true; }
            return false;
        }
        for (const [id, members] of grp.expandedMembers) if (members.indexOf(key) >= 0) { this.regroup(() => this.expandedGroups.delete(id)); return true; }
        const nd = m.byKey.get(key);
        if (this.mode === "stages" && nd && nd.col < m.ncol - 1 && !grp.from.has(key) && nd.outV > 0) { this.regroup(() => this.collapsedDown.add(key)); return true; }
        return false;
    }

    // ── Orden guardado (Lock layout / Custom) ────────────────────────────────

    private prevLock: boolean | null = null;
    private prevOrder: string | null = null;

    /** Orden guardado vigente: el local (arrastre recién hecho) hasta que vuelva igual por update(); si no, el del informe. */
    private savedKeys(s: Settings): string[] | null {
        if (this.localOrder) {
            if (this.localOrderSrc && s.savedOrder === this.localOrderSrc) this.localOrder = null;
            else return this.localOrder;
        }
        try {
            const v = JSON.parse(s.savedOrder || "[]");
            return Array.isArray(v) ? v.filter(x => typeof x === "string") : null;
        } catch { return null; }
    }

    /** Claves de los nodos reales en el orden que se ve: columna a columna, de arriba abajo. */
    private orderOf(lay: LayoutOut, moved?: { key: string; col: number; y: number }): string[] {
        const cols = new Map<number, LNode[]>();
        lay.nodes.forEach(n => { if (!n.dummy) (cols.get(n.col) || cols.set(n.col, []).get(n.col)).push(n); });
        const out: string[] = [];
        Array.from(cols.keys()).sort((a, b) => a - b).forEach(c => {
            const list = cols.get(c).map(n => ({ key: n.key, y: moved && n.key === moved.key ? moved.y : n.y + n.h / 2 }));
            list.sort((a, b) => a.y - b.y);
            list.forEach(x => out.push(x.key));
        });
        return out;
    }

    /**
     * Guarda el orden: se usa ya en local y se escribe en el informe con espera (nunca dentro de update() ni del callback de
     * selección; SPEC §3). Solo editando: en lectura no se guarda nada para los demás.
     */
    private storeOrder(keys: string[], quiet: boolean): void {
        const json = JSON.stringify(keys);
        this.localOrder = keys;
        this.localOrderSrc = json;
        if (!this.isEditing()) return;
        if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
        this.persistTimer = window.setTimeout(() => {
            this.persistTimer = null;
            if (this.destroyed) return;
            this.host.persistProperties({ merge: [{ objectName: "order", selector: null as any, properties: { saved: json } }] });
        }, quiet ? 400 : 250);
    }

    /** Arrastre vertical de un nodo (orden Custom): el nodo y su etiqueta siguen al puntero; al soltar, nuevo orden. */
    private wireDrag(g: SVGGElement, key: string, col: number, byCol: LNode[][]): void {
        g.style.cursor = "ns-resize";
        g.addEventListener("pointerdown", (e: PointerEvent) => {
            if (e.button !== 0) return;
            const y0 = e.clientY, k = this.screenScale();
            const ln = byCol[col].find(n => n.key === key);
            if (!ln) return;
            const label = this.svg.querySelector<SVGGElement>(`g.tcsk-label[data-label="${CSS.escape(key)}"]`);
            let moved = false;
            const move = (ev: PointerEvent) => {
                const dy = (ev.clientY - y0) / k;
                if (!moved && Math.abs(dy) < 4) return;
                if (!moved) {
                    moved = true; this.dragging = true;
                    this.host.tooltipService.hide({ immediately: true, isTouchEvent: false });
                }
                g.setAttribute("transform", `translate(0,${dy.toFixed(1)})`);
                label?.setAttribute("transform", `translate(0,${dy.toFixed(1)})`);
            };
            const up = (ev: PointerEvent) => {
                g.removeEventListener("pointermove", move);
                g.removeEventListener("pointerup", up);
                g.removeEventListener("pointercancel", up);
                try { g.releasePointerCapture(ev.pointerId); } catch { /* ya liberado */ }
                this.dragging = false;
                if (!moved || !this.lay) return;
                this.justDragged = true;
                window.setTimeout(() => { this.justDragged = false; }, 300);
                const dy = (ev.clientY - y0) / k;
                this.storeOrder(this.orderOf(this.lay, { key, col, y: ln.y + ln.h / 2 + dy }), false);
                this.draw();
            };
            try { g.setPointerCapture(e.pointerId); } catch { /* sin captura */ }
            g.addEventListener("pointermove", move);
            g.addEventListener("pointerup", up);
            g.addEventListener("pointercancel", up);
        });
    }

    private fmtOfRowsCached(l: MLink): string | undefined {
        const valCol = this.valColEff;
        if (!valCol) return this.valueFormat;
        return this.fmtOfRows(valCol, l.rows);
    }

    /** Flecha (NET09): muesca en la entrada del destino. */
    private arrow(g: SVGGElement, x: number, y: number, th: number, color: string): void {
        const a = clamp(th * 0.45, 3, 7);
        this.el("path", { d: `M${(x - a * 1.4).toFixed(2)},${(y - a).toFixed(2)} L${x.toFixed(2)},${y.toFixed(2)} L${(x - a * 1.4).toFixed(2)},${(y + a).toFixed(2)} Z`,
            fill: color, "fill-opacity": 0.85, "pointer-events": "none", class: "tcsk-arrow" }, g);
    }

    // ── Línea de estado ───────────────────────────────────────────────────────

    /**
     * Lo que el diagrama no puede decir por sí solo (SPEC §2): filas leídas, ceros, negativos excluidos, descuadres,
     * Sin números dentro de frases: «Etiqueta: 12».
     */
    private statusItems(): string[] {
        const msgs: string[] = [];
        const m = this.model;
        if (!m) return msgs;
        const st = m.stats;
        const f = (v: number) => this.fmtShort(v, this.valueFormat);
        if (this.truncatedAt) msgs.push(this.t("UI_RowsRead", "Rows read (Power BI has more):") + " " + this.fmtFull(this.truncatedAt, "#,0"));
        if (st.zeros) msgs.push(this.t("UI_Zeros", "Zeros not drawn:") + " " + st.zeros);
        if (this.migrInfo?.dup) msgs.push(this.t("UI_MigrDup", "Entities with two states in one period (first used):") + " " + this.fmtFull(this.migrInfo.dup, "#,0"));
        if (st.negN) msgs.push(this.t("UI_NegExcluded", "Negatives excluded:") + " " + st.negN + " (" + f(st.negSum) + ")");
        if (st.imbalanced) msgs.push(this.t("UI_Imbalanced", "Nodes where inflow ≠ outflow:") + " " + st.imbalanced);
        if (st.loose) msgs.push(this.t("UI_Loose", "Rows with a single stage (no flow):") + " " + st.loose);
        if (this.cmpName && this.cmpLost.n > 0)
            msgs.push(this.t("UI_CmpOnly", "Only in the comparison, not drawn:") + " " + this.cmpLost.n + " (" + f(this.cmpLost.sum) + ")");
        if (this.grp?.hidden) msgs.push(this.t("UI_Grouped", "Nodes grouped:") + " " + this.grp.hidden);
        if (this.grp?.from.size) msgs.push(this.t("UI_Collapsed", "Branches collapsed:") + " " + this.grp.from.size);
        if (this.grp?.fieldNote === "nostage") msgs.push(this.t("UI_NoNest", "Node group: no stage fits inside this field"));
        if (this.isEditing() && !this.formatMode && this.roleBound("nodeGroup") && this.s.groupMode !== "field")
            msgs.push(this.t("UI_NodeGroupOff", "Node group is set: choose Group nodes → By field"));
        if (this.localKeys) msgs.push(this.t("UI_LocalSel", "Too many rows to filter other visuals, selection shown here only:") + " " + this.localRows);
        const wanted = this.attemptedPro();
        if (!this.proActive && wanted.length && !this.isEditing())
            msgs.push(this.t("UI_ReadingFree", "Pro features not applied in reading view:") + " " + wanted.map(w => w.label).join(", "));
        return msgs;
    }

    private setNote(msgs: string[]): void {
        const show = msgs.length > 0 && this.s.statusShow;
        this.noteEl.style.display = show ? "block" : "none";
        if (!show) return;
        const full = msgs.join(" · ");
        // En pequeño, solo el icono «i» con el texto completo en el título y para el lector de pantalla.
        this.noteEl.textContent = this.tier === "s" ? "ⓘ" : full;
        this.noteEl.title = msgs.join("\n");
        this.noteEl.setAttribute("aria-label", full);
        this.noteEl.style.pointerEvents = this.tier === "s" ? "auto" : "none";
        this.noteEl.style.fontSize = this.fz(TEXT_DEFAULTS.note) + "px"; // tipografia: px (fz devuelve px desde pt)
        const hc = this.hc();
        this.offCard = true;
        try { this.noteEl.style.color = hc.on ? hc.fg : this.inkDim(); } finally { this.offCard = false; }
    }

    /** Marca "Pro preview" común a la cartera: solo editando y sin licencia. */
    /**
     * Dot flow (Pro, SPEC §4): cada entidad es un punto dentro de la cinta de su estado inicial → final. La posición sale del
     * nombre de la entidad (no salta al filtrar ni al redibujar): repartido en horizontal por toda la cinta menos el hueco de
     * la etiqueta de flujo junto al destino, y a una altura al azar dentro de su grosor. Un solo trazado por cinta: es estático como un canvas, pero queda en su capa (debajo de nodos y etiquetas) y la
     * selección lo atenúa con la cinta. Sin eventos propios: el punto bajo el ratón se busca desde la cinta (dotAt).
     */
    private drawDots(flowsG: SVGGElement, m: Model, lay: LayoutOut, curv: number, hc: HC): void {
        const geom = new Map(lay.links.map(g => [g.key, g] as [string, typeof lay.links[0]]));
        let area = 0, nDots = 0;
        this.dotLinks.forEach((reps, k) => {
            const g = geom.get(k);
            if (!g || g.back || g.stops.length < 2) return;
            area += g.th * Math.max(0, g.stops[g.stops.length - 1].x - g.stops[0].x) * 0.74;
            nDots += reps.length;
        });
        if (!nDots) return;
        const r = this.s.dotSize > 0 ? clamp(this.s.dotSize, 0.5, 8) : clamp(0.32 * Math.sqrt(area / nDots), 0.9, 3.2);
        const bg = this.pageBg();
        const fmt = (v: number) => v.toFixed(1);
        const dotsG = this.el("g", { class: "tcsk-dots", "pointer-events": "none", "aria-hidden": "true" }, flowsG);
        // Reparto uniforme en horizontal por toda la cinta; junto al destino solo se deja el hueco de la etiqueta de flujo
        // (prueba Desktop 10-12: cortar al 80 % dejaba un muro vertical de puntos).
        const endPad = (this.s.flowLabels ? Math.ceil(this.tw("0000", this.fz(this.s.labelFontSize), this.fam(this.s.labelFontFamily), this.s.labelBold)) + 12 : 6) + r;
        for (const l of m.links) {
            const reps = this.dotLinks.get(l.key), g = geom.get(l.key);
            if (!reps || !g || g.back || g.stops.length < 2) continue;
            const color = hc.on ? hc.fg : (this.linkColors.get(l.key) || "#605E5C");
            // Cinta más fina que el punto: el punto conserva su tamaño y va centrado (cada entidad tiene que verse).
            const rr = r;
            let dOn = "", dOff = "";
            for (const rep of reps) {
                const rnd = seeded(hashName(this.dotEnt.get(rep) || String(rep)));
                const x0 = g.stops[0].x, x1 = g.stops[g.stops.length - 1].x;
                const a = x0 + 6, z = Math.max(a + 4, x1 - endPad);
                const p = curveAtX(g.stops, curv, a + (z - a) * rnd());
                const room = g.th - 2 * rr;
                const off = room > 0 ? rr + rnd() * room : g.th / 2;
                const x = p.x, y = p.y + off;
                const d = `M${fmt(x - rr)},${fmt(y)}a${fmt(rr)},${fmt(rr)} 0 1,0 ${fmt(2 * rr)},0a${fmt(rr)},${fmt(rr)} 0 1,0 ${fmt(-2 * rr)},0`;
                if (this.dotHl && !this.dotHl.has(rep)) dOff += d; else dOn += d;
                const hit: DotHit = { x, y, r: rr, rep, link: l.key, off, stops: g.stops, color };
                this.dotHits.push(hit);
                const ck = Math.floor(x / DOT_CELL) + "," + Math.floor(y / DOT_CELL);
                const cell = this.dotGrid.get(ck);
                if (cell) cell.push(hit); else this.dotGrid.set(ck, [hit]);
            }
            const lg = this.el("g", { "data-dots": "l:" + l.key, class: "tcsk-dotset" }, dotsG);
            const stroke = rr >= 1.5 && !hc.on ? { stroke: bg, "stroke-width": 0.5 } : {};
            if (dOff) this.el("path", { d: dOff, fill: color, "fill-opacity": 0.25, ...stroke }, lg);
            if (dOn) this.el("path", { d: dOn, fill: color, "fill-opacity": hc.on ? 1 : 0.9, ...stroke }, lg);
        }
    }

    /** Punto de Dot flow bajo el ratón (coordenadas de pantalla), o null. Busca en la celda y sus vecinas. */
    /** Píxeles de pantalla por píxel de dibujo: Power BI escala la página («Ajustar a la página», zoom) con CSS. */
    private screenScale(): number {
        const w = Number(this.svg.getAttribute("width")), r = this.svg.getBoundingClientRect().width;
        return w > 0 && r > 0 ? r / w : 1;
    }

    private dotAt(cx: number, cy: number): DotHit | null {
        if (!this.dotHits.length) return null;
        const rc = this.svg.getBoundingClientRect(), k = this.screenScale();
        const x = (cx - rc.left) / k, y = (cy - rc.top) / k;
        const gx = Math.floor(x / DOT_CELL), gy = Math.floor(y / DOT_CELL);
        let best: DotHit | null = null, bd = Infinity;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
            const cell = this.dotGrid.get((gx + i) + "," + (gy + j));
            if (!cell) continue;
            for (const h of cell) {
                const d = Math.hypot(h.x - x, h.y - y);
                if (d <= h.r + 2.5 && d < bd) { bd = d; best = h; }
            }
        }
        return best;
    }

    /** Punto bajo el ratón: se marca con un anillo y su recorrido por la cinta; tooltip con la entidad. Null lo quita. */
    private dotHover(h: DotHit | null, cx = 0, cy = 0): boolean {
        if (!h) {
            if (this.dotHoverRep >= 0) { this.svg.querySelectorAll(".tcsk-dothover").forEach(e => e.parentNode.removeChild(e)); this.dotHoverRep = -1; }
            return false;
        }
        if (this.dotHoverRep !== h.rep) {
            this.svg.querySelectorAll(".tcsk-dothover").forEach(e => e.parentNode.removeChild(e));
            this.dotHoverRep = h.rep;
            const hc = this.hc();
            const ink = hc.on ? hc.fg : this.inkMain();
            const s = this.effective();
            const curv = clamp(s.flowCurv, 0, 100) / 100 * 0.5 + 0.05;
            const g = this.el("g", { class: "tcsk-dothover", "pointer-events": "none" }, this.svg);
            this.el("path", { d: curveLine(h.stops, curv, h.off), fill: "none", stroke: ink, "stroke-width": 1.5, "stroke-opacity": 0.8, "stroke-linecap": "round" }, g);
            this.el("circle", { cx: h.x.toFixed(1), cy: h.y.toFixed(1), r: (h.r + 2).toFixed(1), fill: h.color, stroke: ink, "stroke-width": 1.5 }, g);
        }
        const m = this.model;
        const l = m?.links.find(x => x.key === h.link);
        const items: powerbi.extensibility.VisualTooltipDataItem[] = [];
        items.push({ displayName: this.dotEntityName || this.t("UI_Entity", "Entity"), value: this.dotEnt.get(h.rep) || "", color: h.color } as any);
        if (l) items.push({ displayName: this.t("UI_Flow", "Flow"), value: this.joinFlow([m.byKey.get(l.s).name, m.byKey.get(l.t).name]) });
        items.push({ displayName: this.measureName, value: this.fmtFull(this.rowVal[h.rep], this.valueFormat) });
        this.host.tooltipService.show({ dataItems: items, identities: [], coordinates: [cx, cy], isTouchEvent: false });
        return true;
    }

    private renderWatermark(W: number, H: number): void {
        const wanted = this.isPreview() ? this.attemptedPro() : [];
        const hc = this.hc();
        renderProWatermark(this.watermarkEl, wanted.length ? {
            width: W, height: H, title: this.t("UI_ProPreview", "Pro preview"), features: wanted.map(x => x.label),
            highContrast: hc.on ? { foreground: hc.fg, background: hc.bg } : null,
        } : null);
    }

    /** Icono de aviso de la cabecera: filas que Power BI no ha entregado. */
    private warnings(): void {
        const host: any = this.host;
        if (typeof host.displayWarningIcon !== "function") return;
        if (this.truncatedAt) {
            host.displayWarningIcon(this.t("UI_WarnTitle", "Sankey diagram"),
                this.t("UI_WarnRows", "Power BI sent only part of the rows: the diagram reflects the rows received."));
        } else if (typeof host.hideWarningIcon === "function") host.hideWarningIcon();
    }

    // ── Interacción ───────────────────────────────────────────────────────────

    private wireItem(g: SVGGElement, key: string): void {
        g.addEventListener("click", (e) => {
            if (this.formatMode) return;
            e.stopPropagation();
            if (this.justDragged) { this.justDragged = false; return; }
            this.keyboardNav = false;
            this.selectKeys([key], e.ctrlKey || e.metaKey);
        });
        g.addEventListener("contextmenu", (e) => {
            e.preventDefault(); e.stopPropagation();
            if (!this.canInteract) return;
            this.selectionManager.showContextMenu(this.menuId(this.items.get(key)), { x: e.clientX, y: e.clientY });
        });
        g.addEventListener("mousemove", (e) => {
            if (this.dragging) return;
            // Dot flow: sobre un punto, la entidad; fuera de los puntos, la cinta como siempre.
            if (key.startsWith("l:") && this.dotHover(this.dotAt(e.clientX, e.clientY), e.clientX, e.clientY)) return;
            this.showTooltip(key, e.clientX, e.clientY);
        });
        g.addEventListener("mouseenter", () => { if (!this.dragging) this.setHover(key); });
        g.addEventListener("mouseleave", () => { this.host.tooltipService.hide({ immediately: false, isTouchEvent: false }); this.dotHover(null); this.setHover(null); });
        if (key.startsWith("n:")) {
            g.addEventListener("focus", () => {
                const r = g.getBoundingClientRect();
                this.showTooltip(key, r.left + r.width / 2, r.top);
                this.setHover(key);
                this.liveEl.textContent = this.liveText(key);
            });
            g.addEventListener("blur", () => { this.host.tooltipService.hide({ immediately: true, isTouchEvent: false }); this.setHover(null); });
            g.addEventListener("keydown", (e: KeyboardEvent) => this.onKey(e, g, key));
        }
    }

    /** Panel de small multiples al que pertenece una clave de nodo o de cinta (sin el «n:»/«l:»), o null. */
    private panelOf(key: string): Panel | null {
        const i = key.indexOf(PSEP);
        if (i < 0 || key[0] !== "P") return null;
        return this.panels[Number(key.slice(1, i))] ?? null;
    }

    private panelField(): string {
        return this.lastDv?.categorical?.categories?.find(c => c.source.roles?.["panel"])?.source.displayName || this.t("Role_panel", "Small multiples");
    }

    private modelOf(key: string): Model | null { return this.panelOf(key)?.model ?? this.model; }

    /** Región viva: «Channel → Online, 1,2 M, 44 % of Channel». */
    private liveText(key: string): string {
        const it = this.items.get(key);
        const nd = it?.node;
        if (!nd) return "";
        const colName = this.colNames[this.mode === "pairs" ? (nd.col === 0 ? 0 : 1) : nd.col] || "";
        const tot = this.colTotals(this.modelOf(nd.key))[nd.col];
        const ofName = colName;
        const pn = this.panelOf(nd.key);
        const share = tot > 0 ? this.pct(nd.size / tot) : "";
        return (pn ? pn.name + ": " : "") + (colName ? this.joinFlow([colName, nd.name]) : nd.name) + ", " + this.fmtFull(nd.size, this.nodeFmt.get(nd.key)) + (share ? ", " + share + (ofName ? " " + this.t("UI_Of", "of") + " " + ofName : "") : "");
    }

    /** Teclado: una parada de Tab; ↑/↓ nodos en la etapa, ←/→ entre etapas; Enter selecciona, Ctrl+Enter suma, Shift+F10 menú. */
    private onKey(e: KeyboardEvent, g: SVGGElement, key: string): void {
        this.keyboardNav = true;
        const ci = Number(g.getAttribute("data-ci")), ri = Number(g.getAttribute("data-ri"));
        const pi = g.getAttribute("data-pi") || "";
        const all = Array.from(this.svg.querySelectorAll<SVGGElement>("g.tcsk-node")).filter(x => (x.getAttribute("data-pi") || "") === pi);
        const go = (target: SVGGElement | undefined) => {
            if (!target) return;
            all.forEach(x => x.setAttribute("tabindex", x === target ? "0" : "-1"));
            this.focusKey = target.getAttribute("data-item") || "";
            target.focus();
        };
        const colOf = (c: number) => all.filter(x => Number(x.getAttribute("data-ci")) === c);
        const cols = Array.from(new Set(all.map(x => Number(x.getAttribute("data-ci"))))).sort((a, b) => a - b);
        let handled = true;
        switch (e.key) {
            case "ArrowRight": case "ArrowLeft": {
                const k = cols.indexOf(ci) + (e.key === "ArrowRight" ? 1 : -1);
                const target = colOf(cols[(k + cols.length) % cols.length]);
                go(target[Math.min(ri, target.length - 1)]);
                break;
            }
            case "ArrowUp": case "ArrowDown": {
                const here = colOf(ci);
                const k = ri + (e.key === "ArrowDown" ? 1 : -1);
                go(here[(k + here.length) % here.length]);
                break;
            }
            case "+": case "-": handled = this.toggleKey(key.slice(2), e.key === "+"); break;
            case "Home": go(all[0]); break;
            case "End": go(all[all.length - 1]); break;
            case "Enter": case " ": this.selectKeys([key], e.ctrlKey || e.metaKey); break;
            case "Escape": if (this.canInteract) { this.localKeys = null; this.selectionManager.clear().then(() => this.paint()); } break;
            case "F10": case "ContextMenu": {
                if (e.key === "F10" && !e.shiftKey) { handled = false; break; }
                const r = g.getBoundingClientRect();
                if (this.canInteract) this.selectionManager.showContextMenu(this.menuId(this.items.get(key)), { x: r.left + r.width / 2, y: r.top });
                break;
            }
            default: handled = false;
        }
        if (handled) { e.preventDefault(); e.stopPropagation(); }
    }

    /** Items seleccionados: la selección local (por encima del tope), la de Power BI o la de un marcador. */
    /**
     * Items seleccionados. Un item cuenta si TODAS sus identidades están en la selección: con identidades de fila, un nodo
     * comparte filas con sus cintas y con nodos de otras etapas, y «alguna en común» marcaba media gráfica y rompía el
     * segundo clic (no deseleccionaba). Vale igual para marcadores y selección desde fuera.
     */
    private selectedItems(): Set<string> {
        if (this.localKeys) return new Set(this.localKeys);
        const own = this.selectionManager.getSelectionIds() as ISelectionId[];
        const sel = own.length ? own : this.restoredIds;
        const out = new Set<string>();
        if (!sel.length) return out;
        const keys = new Set(sel.map(id => this.keyOf(id)));
        const igual = (x: any) => sel.some(id => !!(x?.equals?.(id) || (id as any)?.equals?.(x)));
        this.items.forEach(it => {
            if (it.ids.length && it.ids.every(id => keys.has(this.keyOf(id)) || igual(id))) out.add(it.key);
        });
        return out;
    }

    /** Lo que el usuario pulsó, mientras la selección viva siga siendo la que pasó el visual (para alternar con un clic). */
    private clicked(): Set<string> {
        const own = this.selectionManager.getSelectionIds() as ISelectionId[];
        if (this.localKeys) return new Set(this.localKeys);
        if (this.clickKeys && own.length && own.length === this.clickIds.size && own.every(id => this.clickIds.has(this.keyOf(id)))) return new Set(this.clickKeys);
        return this.selectedItems();
    }

    /** Menú contextual: un item con varias identidades no se reduce a la primera; se abre sin dato. */
    private menuId(it: Item | undefined): ISelectionId {
        return it && it.ids.length === 1 ? it.ids[0] : ({} as ISelectionId);
    }

    /** Selección con TODAS las identidades de cada item. La lista se calcula aquí y se pasa entera (no alterna). */
    private selectKeys(keys: string[], add: boolean): void {
        if (!this.canInteract || !keys.length) return;
        const actual = this.clicked();
        this.restoredIds = [];
        let next: Set<string>;
        if (add) {
            next = new Set(actual);
            const todos = keys.every(k => actual.has(k));
            keys.forEach(k => todos ? next.delete(k) : next.add(k));
        } else {
            const mismo = actual.size === keys.length && keys.every(k => actual.has(k));
            next = mismo ? new Set() : new Set(keys);
        }
        const ids: ISelectionId[] = [];
        const seen = new Set<string>();
        next.forEach(k => this.items.get(k)?.ids.forEach(id => { const kk = this.keyOf(id); if (!seen.has(kk)) { seen.add(kk); ids.push(id); } }));
        const noIds = next.size > 0 && !ids.length;
        if (ids.length > MAX_IDS || noIds) {
            // Por encima del tope (o nodos sintéticos sin fila: Total, Result, Loss) no se llama a select(): solo dentro del visual.
            this.localKeys = next;
            this.localRows = ids.length;
            this.selectionManager.clear().then(() => { if (ids.length > MAX_IDS) this.setNote(this.statusItems().concat(this.drawNotes)); this.paint(); });
            return;
        }
        const hadLocal = !!this.localKeys;
        this.localKeys = null;
        this.clickKeys = next.size ? next : null;
        this.clickIds = new Set(ids.map(id => this.keyOf(id)));
        if (!ids.length) this.selectionManager.clear().then(() => this.paint());
        else this.selectionManager.select(ids, false).then(() => this.paint());
        if (hadLocal) this.setNote(this.statusItems().concat(this.drawNotes));
    }

    /** Comparison en el tooltip: la medida de comparación y el cambio en valor y en %. */
    private cmpTips(items: powerbi.extensibility.VisualTooltipDataItem[], v: number, c: number | null | undefined, f: (x: number) => string): void {
        if (!this.cmpName || c === null || c === undefined) return;
        items.push({ displayName: this.cmpName, value: f(c) });
        const d = v - c;
        const sign = d > 0 ? "+" : d < 0 ? "−" : "±";
        items.push({ displayName: this.t("UI_Change", "Change"), value: c > 0 ? sign + f(Math.abs(d)) + " (" + sign + this.pct(Math.abs(d / c), 1) + ")" : this.t("UI_New", "new") });
    }

    private showTooltip(key: string, x: number, y: number): void {
        const it = this.items.get(key);
        const m = this.modelOf(key.slice(2));
        if (!it || !m) return;
        const items: powerbi.extensibility.VisualTooltipDataItem[] = [];
        const pn = this.panelOf(key.slice(2));
        if (pn) items.push({ displayName: this.panelField(), value: pn.name });
        const tipsFor = (rows: number[]) => {
            // Las medidas de tooltip no son aditivas: solo si el item es una sola fila.
            if (rows.length !== 1) return;
            const i = rows[0];
            for (const tc of this.tipCols) {
                const raw = tc.values[i];
                const nv = this.num(raw);
                items.push({ displayName: tc.source.displayName, value: nv !== null ? this.fmtFull(nv, this.rowFormat(tc, i) ?? (tc.source.format || undefined)) : (raw === null || raw === undefined ? "" : String(raw)) });
            }
        };
        if (it.node) {
            const nd = it.node;
            const f = (v: number) => this.fmtFull(v, this.nodeFmt.get(nd.key));
            const colName = this.mode === "pairs" ? "" : this.colNames[nd.col];
            items.push({ displayName: colName || this.t("UI_Node", "Node"), value: nd.name, color: this.colors.get(nd.key) } as any);
            items.push({ displayName: this.measureName, value: f(nd.size) });
            const tot = this.colTotals(m)[nd.col];
            if (tot > 0) items.push({ displayName: this.t("UI_ShareStage", "% of stage"), value: this.pct(nd.size / tot, 1) });
            if (nd.inV > 0 && nd.outV > 0) {
                items.push({ displayName: this.t("UI_Inflow", "Inflow"), value: f(nd.inV) });
                items.push({ displayName: this.t("UI_Outflow", "Outflow"), value: f(nd.outV) });
                if (nd.inV - nd.outV > 1e-9 * nd.inV) items.push({ displayName: this.t("UI_NoOutflow", "No outflow"), value: f(nd.inV - nd.outV) });
                else if (nd.outV - nd.inV > 1e-9 * nd.outV) items.push({ displayName: this.t("UI_NoInflow", "No inflow"), value: f(nd.outV - nd.inV) });
            } else if (nd.thru > Math.max(nd.inV, nd.outV) && this.mode === "stages") {
                items.push({ displayName: nd.inV > 0 ? this.t("UI_NoOutflow", "No outflow") : this.t("UI_NoInflow", "No inflow"), value: f(nd.thru - Math.max(nd.inV, nd.outV)) });
            }
            // A→A cuenta una vez (fallo #65 del de Microsoft).
            const self = m.links.find(l => l.self && l.s === nd.key);
            if (self) items.push({ displayName: this.t("UI_Loop", "Loop (counted once)"), value: f(self.value) });
            this.cmpTips(items, nd.size, nd.cmp, f);
            if (m.hasHl) items.push({ displayName: this.t("UI_Highlighted", "Highlighted"), value: f(Math.max(nd.hlIn, nd.hlOut, nd.hlThru)) });
            tipsFor(nd.rows);
        } else if (it.link) {
            const l = it.link;
            const sn = m.byKey.get(l.s), tn = m.byKey.get(l.t);
            const fmt = this.fmtOfRowsCached(l);
            const f = (v: number) => this.fmtFull(v, fmt);
            items.push({ displayName: this.t("UI_Flow", "Flow"), value: this.joinFlow([sn.name, tn.name]), color: this.linkColors.get(l.key) } as any);
            items.push({ displayName: this.measureName, value: f(l.value) });
            if (sn.outV > 0) items.push({ displayName: this.t("UI_ShareSource", "% of source"), value: this.pct(l.value / sn.outV, 1) });
            if (tn.inV > 0) items.push({ displayName: this.t("UI_ShareTarget", "% of target"), value: this.pct(l.value / tn.inV, 1) });
            this.cmpTips(items, l.value, l.cmp, f);
            if (l.back) items.push({ displayName: this.t("UI_Return", "Return"), value: this.t("UI_ReturnWhy", "closes a cycle") });
            if (m.hasHl && l.hl !== null) items.push({ displayName: this.t("UI_Highlighted", "Highlighted"), value: f(l.hl) });
            tipsFor(l.rows);
        }
        this.host.tooltipService.show({ dataItems: items, identities: it.ids.length <= MAX_IDS ? it.ids : [], coordinates: [x, y], isTouchEvent: false });
    }

    /**
     * Rastreo al pasar el ratón (SPEC §2, §6). Etapas: cada fila es un recorrido, así que se resalta la PARTE de cada cinta
     * que pasa por el nodo o la cinta (franja con grosor exacto). Pares: solo la conexión directa, nunca
     * «x llega a C». Sin redibujar el diagrama ni emitir eventos: una capa encima y atributos.
     */
    private setHover(key: string | null): void {
        if (this.hoverKey === key) return;
        this.hoverKey = key;
        this.svg.querySelectorAll(".tcsk-trace").forEach(e => e.parentNode.removeChild(e));
        const pn = key ? this.panelOf(key.slice(2)) : null;
        const m = pn ? pn.model : this.model, lay = pn ? pn.lay : this.lay;
        if (!m || !lay || !key || this.formatMode) { this.paint(); return; }
        const it = this.items.get(key);
        if (!it) { this.paint(); return; }
        const s = this.effective();
        const op = clamp(s.flowOpacity, 5, 100) / 100;
        const curv = clamp(s.flowCurv, 0, 100) / 100 * 0.5 + 0.05;
        const part = new Map<string, number>();
        const nodesOn = new Set<string>();
        if (this.mode === "stages") {
            const rows = new Set(it.node ? it.node.rows : it.link.rows);
            for (const l of m.links) {
                let v = 0;
                for (const r of l.rows) if (rows.has(r)) v += this.rowVal[r] > 0 ? this.rowVal[r] : 0;
                if (v > 0) { part.set(l.key, Math.min(1, v / l.value)); nodesOn.add(l.s); nodesOn.add(l.t); }
            }
            if (it.node) nodesOn.add(it.node.key);
        } else {
            for (const l of m.links) {
                const on = it.node ? (l.s === it.node.key || l.t === it.node.key) : l.key === it.link.key;
                if (on) { part.set(l.key, 1); nodesOn.add(l.s); nodesOn.add(l.t); }
            }
            if (it.node) nodesOn.add(it.node.key);
        }
        // Resto al 15 %, recorrido al 80 % (SPEC §3).
        this.svg.querySelectorAll<SVGGElement>("g.tcsk-flow").forEach(g => {
            g.querySelectorAll<SVGPathElement>(".tcsk-rib").forEach(rib => {
                const attr = rib.getAttribute("fill") === "none" ? "stroke-opacity" : "fill-opacity";
                rib.setAttribute(attr, String(Math.min(op, 0.15)));
            });
        });
        this.svg.querySelectorAll<SVGGElement>("g.tcsk-node").forEach(g => g.setAttribute("opacity", nodesOn.has((g.getAttribute("data-item") || "").slice(2)) ? "1" : "0.35"));
        const flowsG = pn ? this.svg.querySelector(`.tcsk-panel[data-panel="${this.panels.indexOf(pn)}"] .tcsk-flows`) : this.svg.querySelector(".tcsk-flows");
        const geomBy = new Map(lay.links.map(g => [g.key, g] as [string, typeof lay.links[0]]));
        part.forEach((frac, lk) => {
            const g = geomBy.get(lk);
            if (!g || !flowsG) return;
            const color = this.linkColors.get(lk);
            if (g.back) {
                const bp = backPath(g.back, g.th, frac);
                this.el("path", { d: bp.d, fill: "none", stroke: color, "stroke-width": Math.max(0.5, bp.w).toFixed(2), "stroke-opacity": 0.8, "pointer-events": "none", class: "tcsk-trace" }, flowsG);
            } else {
                this.el("path", { d: ribbonPath(g.stops, g.th, curv, frac), fill: color, "fill-opacity": Math.max(op, 0.8), "pointer-events": "none", class: "tcsk-trace" }, flowsG);
            }
        });
        // Dot flow: los puntos encima del rastro; los de las cintas fuera del recorrido, atenuados.
        const dotsG = flowsG?.querySelector(".tcsk-dots");
        if (dotsG) {
            flowsG.appendChild(dotsG);
            dotsG.querySelectorAll<SVGGElement>("g.tcsk-dotset").forEach(d => d.setAttribute("opacity", part.has((d.getAttribute("data-dots") || "").slice(2)) ? "1" : "0.2"));
        }
        this.retint();
    }

    /**
     * Texto encima de una cinta (etiquetas de flujo y de etapas intermedias): blanco o negro según cómo se ve la cinta en
     * ese momento. Al pasar el ratón o seleccionar cambia su opacidad (prueba Desktop 08-12: Horeca se oscurecía y el
     * texto seguía negro).
     */
    private retint(): void {
        if (this.hc().on) return;
        const bg = this.pageBg(), lc = this.effective().labelColor;
        const cands = (lc && hexToRgb(lc) ? [lc] : []).concat(["#FFFFFF", "#252423"]);
        // Color que se ve en un punto: el fondo y encima, en orden de pintado, cada cinta que pasa por ahí con su opacidad
        // de ese momento (reposo, recorrido del ratón o selección), incluidas las capas de resalte y de recorrido.
        const seen = (paths: SVGPathElement[], x: number, y: number): string => {
            let c = bg;
            const pt = new DOMPoint(x, y);
            for (const p of paths) {
                const stroke = p.getAttribute("fill") === "none";
                const col = stroke ? p.getAttribute("stroke") : p.getAttribute("fill");
                if (!col || !hexToRgb(col)) continue;
                const inside = stroke ? (p as any).isPointInStroke?.(pt) : (p as any).isPointInFill?.(pt);
                if (!inside) continue;
                let a = Number(p.getAttribute(stroke ? "stroke-opacity" : "fill-opacity") ?? "1");
                for (let e = p.parentElement; e && !e.classList.contains("tcsk-flows"); e = e.parentElement) a *= Number(e.getAttribute("opacity") ?? "1");
                c = mixHex(col, c, Math.max(0, Math.min(1, isFinite(a) ? a : 1)));
            }
            return c;
        };
        this.svg.querySelectorAll<SVGTextElement>("text[data-ul]").forEach(t => {
            const root = t.closest(".tcsk-panel") || this.svg;
            const paths = Array.from(root.querySelectorAll<SVGPathElement>(".tcsk-flows path:not(.tcsk-wide):not(.tcsk-ghost)"));
            let bb: DOMRect;
            try { bb = t.getBBox(); } catch { return; }
            if (!bb.width) return;
            const cy = bb.y + bb.height / 2;
            const unders = [bb.x + 2, bb.x + bb.width / 2, bb.x + bb.width - 2].map(x => seen(paths, x, cy));
            // El que mejor se lee en el peor de los tres puntos; el color elegido en Labels, si llega a 4,5:1 en todos.
            let best = cands[cands.length - 1], bestMin = -1;
            for (const c of cands) {
                const mn = Math.min(...unders.map(u => contrastRatio(c, u)));
                if (c === lc && mn >= 4.5) { best = c; break; }
                if (mn > bestMin) { bestMin = mn; best = c; }
            }
            t.setAttribute("fill", best);
            // Texto partido entre dos fondos (mitad sobre una cinta oscura, mitad sobre una clara): ningún color se lee en los
            // dos, así que solo entonces un reborde fino del color contrario. El resto, sin reborde (Tino, 08-12).
            if (bestMin >= 0 && bestMin < 3) {
                t.setAttribute("stroke", best === "#FFFFFF" ? "#252423" : "#FFFFFF");
                t.setAttribute("stroke-width", "2.2"); t.setAttribute("stroke-opacity", "0.85"); t.setAttribute("paint-order", "stroke");
                t.setAttribute("stroke-linejoin", "round");
            } else ["stroke", "stroke-width", "stroke-opacity", "paint-order", "stroke-linejoin"].forEach(k => t.removeAttribute(k));
        });
    }

    /**
     * Repintado ligero de la selección (clic, marcador, teclado): solo atributos, sin rehacer el SVG y sin eventos de
     * render. Nunca this.update().
     */
    private paint(): void {
        const sysHc = !!(this.host.colorPalette as any)?.isHighContrast;
        this.root.style.setProperty("--tcsk-focus", sysHc ? this.hc().sel : (this.s.a11yFocusColor || "#1F4E80"));
        this.root.style.setProperty("--tcsk-focus-w", clamp(this.s.a11yFocusWidth, 1, 6) + "px");
        if (!this.hasData || this.hoverKey) return;
        const sel = this.selectedItems();
        const has = sel.size > 0;
        const selNodes = new Set<string>();
        sel.forEach(k => { if (k.startsWith("n:")) selNodes.add(k.slice(2)); });
        this.svg.querySelectorAll<SVGGElement>("g.tcsk-node").forEach(g => {
            const k = g.getAttribute("data-item") || "";
            const on = !has || sel.has(k);
            g.setAttribute("opacity", on ? "1" : "0.3");
            g.setAttribute("aria-selected", has && on ? "true" : "false");
        });
        this.svg.querySelectorAll<SVGGElement>("g.tcsk-flow").forEach(g => {
            const k = g.getAttribute("data-item") || "";
            const it = this.items.get(k);
            const on = !has || sel.has(k) || (it?.link && (selNodes.has(it.link.s) || selNodes.has(it.link.t)));
            g.querySelectorAll<SVGPathElement>(".tcsk-rib").forEach(rib => {
                const base = Number(rib.getAttribute("data-op") || "0.38");
                const attr = rib.getAttribute("fill") === "none" ? "stroke-opacity" : "fill-opacity";
                rib.setAttribute(attr, String(on ? base : base * 0.3));
            });
            g.setAttribute("opacity", on ? "1" : "0.6");
            this.svg.querySelector(`g.tcsk-dotset[data-dots="${CSS.escape(k)}"]`)?.setAttribute("opacity", on ? "1" : "0.25");
        });
        this.retint();
        const all = this.svg.querySelectorAll<SVGGElement>("g.tcsk-node");
        if (all.length && !this.svg.querySelector("g.tcsk-node[tabindex='0']")) {
            const f = Array.from(all).find(g => g.getAttribute("data-item") === this.focusKey) || all[0];
            f.setAttribute("tabindex", "0");
        }
        if (this.keyboardNav) this.svg.querySelector<SVGGElement>("g.tcsk-node[tabindex='0']")?.focus();
        const m = this.model;
        this.svg.setAttribute("aria-label", this.t("UI_AriaChart", "Sankey diagram") + ": " + (m?.nodes.length ?? 0) + " " +
            this.t("UI_AriaNodes", "nodes") + ", " + (m?.links.length ?? 0) + " " + this.t("UI_AriaFlows", "flows"));
    }

    // ── Pantalla de inicio y estados vacíos ───────────────────────────────────

    /** Silueta gris de tres etapas (estado vacío, SPEC §3). */
    private silhouette(w: number, h: number, hc: HC): SVGSVGElement {
        const svg = document.createElementNS(SVG, "svg") as SVGSVGElement;
        svg.setAttribute("width", String(w)); svg.setAttribute("height", String(h)); svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("viewBox", "0 0 120 60");
        const col = hc.on ? hc.fg : "#C8C6C4";
        const nodes: [number, number, number][] = [[2, 4, 22], [2, 30, 26], [56, 2, 30], [56, 36, 20], [110, 6, 18], [110, 28, 14], [110, 46, 10]];
        const rib = (x0: number, y0: number, x1: number, y1: number, th: number) => {
            const mx = (x0 + x1) / 2;
            this.el("path", { d: `M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1} L${x1},${y1 + th} C${mx},${y1 + th} ${mx},${y0 + th} ${x0},${y0 + th} Z`, fill: col, "fill-opacity": hc.on ? 0.3 : 0.45 }, svg);
        };
        rib(8, 4, 56, 2, 14); rib(8, 18, 56, 36, 8); rib(8, 30, 56, 16, 16); rib(8, 46, 56, 44, 10);
        rib(62, 2, 110, 6, 18); rib(62, 20, 110, 28, 12); rib(62, 36, 110, 40, 10); rib(62, 46, 110, 46, 10);
        for (const [x, y, hh] of nodes) this.el("rect", { x, y, width: 6, height: hh, rx: 1, fill: col }, svg);
        return svg;
    }

    /** Qué es, los cuatro caminos de datos, la pista de lo que falta, ayuda y qué añade el Pro. Tres tamaños. */
    private landing(w: number, h: number): void {
        this.svg.style.display = "none";
        const el = this.landingEl;
        while (el.firstChild) el.removeChild(el.firstChild);
        const size = (w >= 600 && h >= 340) ? "l" : (w >= 360 && h >= 220) ? "m" : "s";
        el.className = "tcsk-landing tcsk-landing-" + size;
        el.style.display = "flex";
        const hc = this.hc();
        const fg = hc.on ? hc.fg : "";
        const mk = (tag: string, cls?: string, text?: string): HTMLElement => {
            const n = document.createElement(tag);
            if (cls) n.className = cls;
            if (text !== undefined) n.textContent = text;
            if (fg) n.style.color = fg;
            return n;
        };
        const T = (k: string, d: string) => this.t(k, d);
        const box = mk("div", "tcsk-l-box");
        el.appendChild(box);
        const head = mk("div", "tcsk-l-head");
        const img = document.createElement("img");
        img.src = LANDING_ICON; img.alt = ""; img.className = "tcsk-l-icon";
        head.appendChild(img);
        const titles = mk("div");
        titles.appendChild(mk("div", "tcsk-l-title", "Sankey Diagram by TCViz"));
        if (size !== "s") titles.appendChild(mk("div", "tcsk-l-tag", size === "l"
            ? T("Landing_Tagline", "How much goes from where to where, and does it add up? Proportional, stable and readable at report size.")
            : T("Landing_TaglineShort", "How much goes from where to where.")));
        head.appendChild(titles);
        box.appendChild(head);
        // Pista: qué falta para dibujar (combinación incompleta → pista, nunca error).
        const hints: Record<string, [string, string]> = {
            needSource: ["Landing_NeedSource", "Add a field to Source as well: pairs mode needs Source and Target."],
            needTarget: ["Landing_NeedTarget", "Add a field to Target as well: pairs mode needs Source and Target."],
            needStages: ["Landing_NeedStages", "Add a second field to Stages: one column per field."],
            needValue: ["Landing_NeedValue", "Add a measure to Value."],
            needFields: ["Landing_NeedFields", "Add the node fields: Source and Target, Stages, or Entity + Period + State."],
            needMigr: ["Landing_NeedMigr", "Migration mode needs Entity, Period and State."],
            needValueMigr: ["Landing_NeedValueMigr", "Add a measure to Value: Count of the entity counts entities."],
            nodata: ["UI_NoData", "No positive values to draw with the current filters."],
            toomany: ["UI_TooMany", "Too many flows to draw. Group small nodes, use fewer fields or filter the data."],
        };
        const hint = hints[this.emptyReason];
        if (hint) {
            const p = mk("p", "tcsk-l-do tcsk-l-hint", T(hint[0], hint[1]));
            box.appendChild(p);
            if (this.emptyReason === "nodata" && this.model) {
                const st = this.model.stats;
                const parts: string[] = [];
                if (st.zeros) parts.push(T("UI_Zeros", "Zeros not drawn:") + " " + st.zeros);
                if (st.negN) parts.push(T("UI_NegExcluded", "Negatives excluded:") + " " + st.negN);
                if (parts.length) box.appendChild(mk("p", "tcsk-l-do", parts.join(" · ")));
            }
            if (this.emptyReason === "toomany")
                box.appendChild(mk("p", "tcsk-l-do", T("Obj_nodes", "Nodes") + ": " + this.fmtFull(this.tooMany.nodes, "#,0") + " · " + T("Obj_flows", "Flows") + ": " + this.fmtFull(this.tooMany.links, "#,0")));
        }
        const link = (txt: string, url: string, cls: string): HTMLElement => {
            const a = mk("a", cls) as HTMLAnchorElement;
            a.href = url; a.tabIndex = 0; a.textContent = txt;
            if (hc.on) { a.style.background = "transparent"; a.style.borderColor = fg; }
            const open = (e: Event) => { e.preventDefault(); e.stopPropagation(); this.host.launchUrl(url); };
            a.addEventListener("click", open);
            a.addEventListener("keydown", (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") open(e); });
            return a;
        };
        const links: [string, string, string][] = [[T("Landing_Guide", "Setup guide"), T("Landing_GuideSub", "support page"), URL_GUIDE]];
        if (URL_PRODUCT) links.push([T("Landing_Product", "Product page"), "tcviz.com", URL_PRODUCT]);
        if (URL_VIDEO) links.push([T("Landing_Video", "Video"), "YouTube", URL_VIDEO]);
        // Los caminos de datos (SPEC §3).
        const R = (k: string, fb: string) => T("Role_" + k, fb);
        const paths: [string, string][] = [
            [R("source", "Source") + " + " + R("target", "Target") + " + " + R("values", "Value"), T("Landing_P1", "a flow table: from, to, how much")],
            [R("stages", "Stages") + " + " + R("values", "Value"), T("Landing_P2", "two to ten fields: channel → region → product")],
            [R("entity", "Entity") + " + " + R("period", "Period") + " + " + R("state", "State"), T("Landing_P4m", "first state against last, per entity")],
        ];
        if (size === "s") {
            const row = mk("div", "tcsk-l-inline");
            row.appendChild(link(links[0][0], links[0][2], "tcsk-l-a"));
            if (!hint) box.appendChild(mk("p", "tcsk-l-do", paths[0][0] + " · " + paths[1][0]));
            box.appendChild(row);
            return;
        }
        const L = size === "l";
        const list = mk("ol", "tcsk-l-steps");
        paths.forEach(([well, why], k) => {
            const li = mk("li");
            const num = mk("b", "tcsk-l-n", String(k + 1));
            if (hc.on) { num.style.background = fg; num.style.color = hc.bg; }
            li.appendChild(num);
            const sp = mk("span");
            sp.appendChild(mk("strong", "tcsk-l-well", well));
            if (L) sp.appendChild(document.createTextNode(" · " + why));
            li.appendChild(sp);
            list.appendChild(li);
        });
        if (L) {
            const cols = mk("div", "tcsk-l-cols");
            const c1 = mk("div");
            c1.appendChild(mk("div", "tcsk-l-lbl", T("Landing_Start3", "Three ways to start")));
            c1.appendChild(list);
            const c2 = mk("div");
            c2.appendChild(this.silhouette(200, 100, hc));
            const lk = mk("div", "tcsk-l-links");
            for (const [txt, sub, url] of links) {
                const a = link(txt, url, "tcsk-l-card");
                a.appendChild(mk("small", "tcsk-l-sub", sub));
                lk.appendChild(a);
            }
            c2.appendChild(lk);
            cols.appendChild(c1); cols.appendChild(c2);
            box.appendChild(cols);
        } else {
            box.appendChild(list);
            const row = mk("div", "tcsk-l-inline");
            for (const l of links) row.appendChild(link(l[0], l[2], "tcsk-l-a"));
            box.appendChild(row);
        }
        if (!this.isPro && L) {
            const pro = mk("div", "tcsk-l-pro");
            const chip = mk("span", "tcsk-l-chip", "Pro");
            if (hc.on) { chip.style.background = "transparent"; chip.style.border = "1px solid " + fg; }
            pro.appendChild(chip);
            pro.appendChild(mk("span", undefined, T("Landing_ProSankey2", "The six collection styles, budget or prior period comparison on every ribbon, group nodes by field and small multiples.")));
            pro.appendChild(mk("span", undefined, " " + T("Landing_ProMore", "Also: what explains the change and, in migration, one dot per entity.")));
            box.appendChild(pro);
        }
    }

    // ── Plantillas de formato (copiar y pegar, OKviz F13) ─────────────────────

    /**
     * Lo que no viaja: la guía y el propio interruptor, lo que depende de los datos de este visual (orden guardado,
     * agrupar y su estado, colores por nodo), lo que cambia la lectura de la cifra (unidades, costes en negativo o
     * positivo, pasos vacíos), las reglas fx y la accesibilidad, que es de quien edita. Los textos nunca viajan.
     */
    private static readonly FORMATO_FUERA = ["style.guide", "style.copyFormat", "order", "clustering", "nodes.fill", "nodes.nodeColor",
        "flows.fill", "labels.units", "accessibility"];

    /**
     * Lista blanca sacada del panel de formato del Sankey. La pieza común lee tarjetas de formattingSettings; este
     * panel está hecho a mano, así que la lista se arma aquí con el mismo resultado: tipo por control y rango.
     */
    private formatSpec(): EspecificacionFormato {
        const out: EspecificacionFormato = {};
        const fuera = Visual.FORMATO_FUERA;
        const put = (d: any, p: PropiedadFormato | null) => {
            if (!d || d.selector || !p || fuera.indexOf(d.objectName) >= 0 || fuera.indexOf(d.objectName + "." + d.propertyName) >= 0) return;
            const r = Visual.FORMATO_RANGO[d.objectName + "." + d.propertyName];
            if (r && p.tipo === "numero") { p.min = r[0]; p.max = r[1]; }
            (out[d.objectName] = out[d.objectName] || {})[d.propertyName] = p;
        };
        const model: any = this.getFormattingModel();
        for (const c of model.cards || []) for (const g of c.groups || []) for (const sl of g.slices || []) {
            const t = sl.control?.type, pr = sl.control?.properties || {};
            if (t === powerbi.visuals.FormattingComponent.FontControl) {
                put(pr.fontFamily?.descriptor, { tipo: "fuente" });
                put(pr.fontSize?.descriptor, { tipo: "numero" });
                if (pr.bold) put(pr.bold.descriptor, { tipo: "si" });
            } else if (t === powerbi.visuals.FormattingComponent.ColorPicker) put(pr.descriptor, { tipo: "color" });
            else if (t === powerbi.visuals.FormattingComponent.ToggleSwitch) put(pr.descriptor, { tipo: "si" });
            else if (t === powerbi.visuals.FormattingComponent.NumUpDown) put(pr.descriptor, { tipo: "numero" });
            else if (t === powerbi.visuals.FormattingComponent.Dropdown) put(pr.descriptor, { tipo: "lista", valores: (pr.items || []).map((i: any) => String(i.value)) });
        }
        return out;
    }

    /** Rangos de los números que viajan: lo que se pega fuera de rango se ignora (igual que lo haría el panel). */
    private static readonly FORMATO_RANGO: Record<string, [number, number]> = {
        "nodes.width": [0, 40], "nodes.gap": [0, 60], "flows.opacity": [5, 100], "flows.curvature": [0, 100], "flows.minWidth": [0, 20],
        "labels.fontSize": [6, 40],
        "smallMultiples.columns": [0, 36], "smallMultiples.gap": [0, 60], "smallMultiples.titleSize": [6, 40],
    };

    /** Panel de copiar/pegar formato: solo en edición, fuera del modo formato y con interacciones. El clic persiste. */
    private renderFormatPanel(): void {
        const vp = this.lastOptions?.viewport;
        const pedido = !!vp && this.isEditing() && !this.formatMode && this.s.copyFormat && this.canInteract;
        if (!pedido) {
            if (this.panelFormato) { this.panelFormato.el.remove(); this.panelFormato = null; }   // al cerrarlo se olvida lo pegado
            return;
        }
        const objetos = () => this.lastDv?.metadata?.objects as any;
        const spec = () => this.formatSpec();
        this.panelFormato = this.panelFormato || crearPanelFormato({
            visual: "sankey", nombre: "Sankey Diagram", locale: String((this.host as any).locale || "en-US"), spec, objetos,
            aplicar: nuevo => this.host.persistProperties(cambiosFormato(nuevo, objetos(), spec(), { style: { copyFormat: false } }) as any),
            cerrar: () => this.host.persistProperties({ merge: [{ objectName: "style", selector: null as any, properties: { copyFormat: false } }] }),
        });
        const hc = this.hc();
        this.panelFormato.colores(hc.on ? { fondo: hc.bg, texto: hc.fg, borde: hc.sel } : null);
        if (this.panelFormato.el.parentNode !== this.root) this.root.appendChild(this.panelFormato.el);
    }

    // ── Asistente de configuración ────────────────────────────────────────────

    /**
     * Panel flotante mientras se edita: qué camino de datos está puesto y elegir estilo. persistProperties sale de un
     * clic, nunca del callback de selección ni de update().
     */
    private renderGuide(): void {
        const el = this.guideEl;
        while (el.firstChild) el.removeChild(el.firstChild);
        const vp = this.lastOptions?.viewport;
        if (!this.isEditing() || this.formatMode || !this.s.guide || !this.canInteract || !vp || vp.width < 380 || vp.height < 260) return;
        const hc = this.hc().on;
        const azul = hc ? "#FFFF00" : "#2B6CB0";
        const fg = hc ? "#FFFFFF" : "#252423";
        const muted = hc ? "#FFFFFF" : "#605E5C";
        el.style.display = "block";
        el.style.background = hc ? "#000000" : "#FFFFFF";
        el.style.borderColor = azul;
        el.style.color = fg;
        el.setAttribute("role", "dialog");
        el.setAttribute("aria-label", this.t("Guide_Title", "Setup guide"));
        el.onclick = (e) => e.stopPropagation();
        el.onkeydown = (e) => e.stopPropagation();
        const terminar = () => {
            this.guideStep = 2;
            this.host.persistProperties({ merge: [{ objectName: "style", selector: null as any, properties: { guide: false } }] });
        };
        const boton = (texto: string, principal: boolean, accion: () => void) => {
            const b = document.createElement("button");
            b.type = "button"; b.textContent = texto;
            b.className = principal ? "tcsk-g-btn tcsk-g-main" : "tcsk-g-btn";
            b.style.borderColor = azul;
            b.style.background = principal ? azul : "transparent";
            b.style.color = principal ? (hc ? "#000000" : "#FFFFFF") : azul;
            b.addEventListener("click", accion);
            return b;
        };
        const cab = document.createElement("div"); cab.className = "tcsk-g-head";
        const paso = document.createElement("div");
        paso.textContent = this.t("Guide_Step", "Setup · step {0} of 3").replace("{0}", String(this.guideStep));
        paso.style.color = azul;
        const cerrar = document.createElement("button");
        cerrar.type = "button"; cerrar.textContent = "✕"; cerrar.className = "tcsk-g-close";
        cerrar.title = this.t("Guide_Close", "Close the guide");
        cerrar.setAttribute("aria-label", cerrar.title);
        cerrar.style.color = muted;
        cerrar.addEventListener("click", terminar);
        cab.appendChild(paso); cab.appendChild(cerrar);
        el.appendChild(cab);
        const titulo = document.createElement("div"); titulo.className = "tcsk-g-title";
        el.appendChild(titulo);
        const pie = document.createElement("div"); pie.className = "tcsk-g-foot";
        if (this.guideStep !== 3) {
            titulo.textContent = this.t("Guide_Shape", "Data shape");
            const items: [boolean, string, string][] = [
                [this.mode === "pairs", this.t("Guide_Pairs", "Pairs"), this.t("Guide_PairsWhy", "Source + Target: a flow table, cycles allowed")],
                [this.mode === "stages" && !this.migrOn, this.t("Role_stages", "Stages"), this.t("Guide_StagesWhy", "two to ten fields, one column each")],
                [this.migrOn, this.t("Role_entity", "Entity") + " + " + this.t("Role_period", "Period") + " + " + this.t("Role_state", "State"), this.t("Landing_P4m", "first state against last, per entity")],
            ];
            const lista = document.createElement("div"); lista.setAttribute("role", "list");
            for (const [hecho, nombre, porque] of items) {
                const f = document.createElement("div"); f.setAttribute("role", "listitem"); f.className = "tcsk-g-item";
                const marca = document.createElement("span");
                marca.textContent = hecho ? "✓" : "○";
                marca.setAttribute("aria-label", hecho ? this.t("Guide_Done", "active") : this.t("Guide_Todo", "not active"));
                marca.style.color = hecho ? (hc ? "#00FF00" : "#107C10") : muted;
                const txt = document.createElement("span");
                const b = document.createElement("b"); b.textContent = nombre;
                txt.appendChild(b); txt.appendChild(document.createTextNode(" — " + porque));
                txt.style.color = hecho ? fg : muted;
                f.appendChild(marca); f.appendChild(txt);
                lista.appendChild(f);
            }
            el.appendChild(lista);
            const nota = document.createElement("div"); nota.className = "tcsk-g-note"; nota.style.color = muted;
            nota.textContent = this.t("Guide_Wells", "The mode follows the field wells you fill; there is no switch.");
            el.appendChild(nota);
            pie.appendChild(boton(this.t("Guide_Next", "Next"), true, () => { this.guideStep = 3; this.renderGuide(); }));
        } else {
            titulo.textContent = this.t("Guide_Style", "Pick a style");
            const rejilla = document.createElement("div"); rejilla.className = "tcsk-g-grid";
            for (const nombre of ["report", "classic", ...PRO_STYLES]) {
                const chip = document.createElement("button");
                chip.type = "button";
                const actual = nombre === this.s.template;
                chip.setAttribute("aria-pressed", String(actual));
                chip.className = "tcsk-g-chip";
                chip.style.borderColor = actual ? azul : "#C8C6C4";
                chip.style.borderWidth = actual ? "2px" : "1px";
                chip.appendChild(this.miniSankey(nombre, hc));
                const etq = document.createElement("div");
                etq.textContent = nombre === "report" ? this.t("Enum_tpl_report", "Report theme") : nombre === "classic" ? this.t("Enum_tpl_classic", "Classic")
                    : nombre.charAt(0).toUpperCase() + nombre.slice(1) + " (Pro)";
                chip.appendChild(etq);
                chip.addEventListener("click", () => {
                    this.host.persistProperties({ merge: [{ objectName: "style", selector: null as any, properties: { template: nombre } }] });
                });
                rejilla.appendChild(chip);
            }
            el.appendChild(rejilla);
            pie.appendChild(boton(this.t("Guide_Back", "Back"), false, () => { this.guideStep = 2; this.renderGuide(); }));
            pie.appendChild(boton(this.t("Guide_Finish", "Finish"), true, terminar));
        }
        el.appendChild(pie);
    }

    /** Miniatura de un estilo: tres nodos y dos cintas con su paleta y su fondo. */
    private miniSankey(name: string, hc: boolean): SVGSVGElement {
        const svg = document.createElementNS(SVG, "svg") as SVGSVGElement;
        svg.setAttribute("width", "60"); svg.setAttribute("height", "44"); svg.setAttribute("aria-hidden", "true");
        const tok = STYLE_TOKENS[name];
        if (tok && !hc) svg.style.background = tok.grad ?? tok.bg;
        const colors = hc ? ["#FFFFFF", "#AAAAAA", "#555555"] : tok ? tok.series.slice(0, 3) : name === "classic" ? CLASSIC.slice(0, 3)
            : (this.themePal.length ? this.themePal.slice(0, 3) : CLASSIC.slice(0, 3));
        const rib = (y0: number, y1: number, th: number, c: string) =>
            this.el("path", { d: `M10,${y0} C30,${y0} 30,${y1} 50,${y1} L50,${y1 + th} C30,${y1 + th} 30,${y0 + th} 10,${y0 + th} Z`, fill: c, "fill-opacity": 0.45 }, svg);
        rib(6, 4, 14, colors[0]); rib(20, 24, 10, colors[1]); rib(30, 14, 8, colors[2]);
        this.el("rect", { x: 6, y: 6, width: 4, height: 32, fill: colors[0] }, svg);
        this.el("rect", { x: 50, y: 4, width: 4, height: 18, fill: colors[1] }, svg);
        this.el("rect", { x: 50, y: 24, width: 4, height: 10, fill: colors[2] }, svg);
        return svg;
    }

    // ── Licencia ──────────────────────────────────────────────────────────────

    /** Se pide una vez, cuando hay datos. Al llegar se repinta sin llamar a update() (eventos 1:1). */
    private requestLicense(): void {
        if (this.licenseRequested) return;
        this.licenseRequested = true;
        if (this.isPro) { this.licenseResolved = true; return; }
        try {
            const lm: any = (this.host as any).licenseManager;
            if (!lm) { this.licenseEnvUnsupported = true; this.licenseResolved = true; return; }
            lm.getAvailableServicePlans().then(
                (r: any) => {
                    if (r?.isLicenseUnsupportedEnv === true || r?.isLicenseInfoAvailable === false) this.licenseEnvUnsupported = true;
                    const plans: any[] = r?.plans ?? [];
                    // Solo Active y Warning (periodo de gracia por un problema de pago) son licencias utilizables.
                    if (plans.some(p => isOurPaidPlan(p.spIdentifier) && (p.state === STATE_ACTIVE || p.state === STATE_WARNING))) this.isPro = true;
                    this.licenseResolved = true;
                    this.refreshAfterLicense();
                },
                () => { this.licenseEnvUnsupported = true; this.licenseResolved = true; this.refreshAfterLicense(); });
        } catch {
            this.licenseEnvUnsupported = true; this.licenseResolved = true;
        }
    }

    private refreshAfterLicense(): void {
        if (this.destroyed || !this.lastOptions) return;
        try {
            // Las funciones Pro cambian colores y estilo: se recalcula y se repinta, sin eventos de render.
            this.readData();
            this.draw();
        } catch (e) { console.error("[Sankey]", e); }
    }

    private cancelLicenseIcon(): void {
        if (this.licenseIconTimer !== null) { window.clearTimeout(this.licenseIconTimer); this.licenseIconTimer = null; }
    }

    private clearLicenseNotice(): void {
        this.lastBlockedNotice = "";
        this.cancelLicenseIcon();
        if (!this.licenseIconShown) return;
        this.licenseIconShown = false;
        try { (this.host as any).licenseManager?.clearLicenseNotification?.(); } catch { /* best-effort */ }
    }

    /** Avisos de Power BI, nunca una interfaz de licencias propia: banner con la función y, ~10 s después, Upgrade. */
    private notifyProFeatureBlocked(): void {
        const lm: any = (this.host as any).licenseManager;
        if (!lm) return;
        if (this.isPro) { this.clearLicenseNotice(); return; }
        const wanted = this.attemptedPro();
        if (!wanted.length) { this.clearLicenseNotice(); return; }
        if (!this.licenseResolved || this.licenseEnvUnsupported) return;
        const signature = wanted.map(w => w.id).join("|") + "|" + JSON.stringify(this.lastDv?.metadata?.objects ?? {});
        if (signature === this.lastBlockedNotice) return;
        this.lastBlockedNotice = signature;
        this.licenseIconShown = true;
        const list = wanted.map(w => w.label).join(", ");
        const msg = (this.isPreview()
            ? this.t("UI_NoticePreview", "Sankey diagram: {0} — part of the Pro plan, shown here as a watermarked preview. Reading view shows the free result.")
            : this.t("UI_NoticeBlocked", "Sankey diagram: {0} — part of the Pro plan. Get a licence to enable it.")).replace("{0}", list);
        const show = () => {
            try { lm.notifyFeatureBlocked?.(msg.slice(0, 500)); } catch { /* best-effort */ }
            this.cancelLicenseIcon();
            this.licenseIconTimer = window.setTimeout(() => {
                this.licenseIconTimer = null;
                if (this.destroyed || this.isPro || !this.licenseIconShown) return;
                try { lm.notifyLicenseRequired?.(NOTIFY_GENERAL); } catch { /* best-effort */ }
            }, 10500);
        };
        let cleared: any;
        try { cleared = lm.clearLicenseNotification?.(); } catch { /* best-effort */ }
        if (cleared && typeof cleared.then === "function") cleared.then(show, show); else show();
    }

    // ── Formato desde el lienzo (on-object) ───────────────────────────────────

    private subSelectable(el: Element, objectName: string, displayName: string, type: powerbi.visuals.SubSelectionStylesType): void {
        if (!this.formatMode) { el.classList.remove(HtmlSubSelectableClass); return; }
        el.classList.add(HtmlSubSelectableClass);
        el.setAttribute(SubSelectableObjectNameAttribute, objectName);
        el.setAttribute(SubSelectableDisplayNameAttribute, displayName);
        el.setAttribute(SubSelectableTypeAttribute, String(type));
    }

    private updateOutlines(options: VisualUpdateOptions): void {
        if (!this.formatMode) return;
        const subs = (options as any).subSelections as powerbi.visuals.CustomVisualSubSelection[] | undefined;
        this.subSelectionHelper.updateOutlinesFromSubSelections(subs ?? [], true);
    }

    private getSubSelectionStyles(subs: powerbi.visuals.CustomVisualSubSelection[]): powerbi.visuals.SubSelectionStyles | undefined {
        const name = subs[0]?.customVisualObjects[0]?.objectName;
        const ref = (objectName: string, propertyName: string, label: string) => ({ reference: { objectName, propertyName }, label });
        switch (name) {
            case "nodes":
                return { type: powerbi.visuals.SubSelectionStylesType.Shape, fill: ref("nodes", "fill", this.t("Prop_nodes_fill", "Color (fx)")) } as any;
            case "flows":
                return { type: powerbi.visuals.SubSelectionStylesType.Shape, fill: ref("flows", "fill", this.t("Prop_flows_fill", "Color (fx)")) } as any;
            case "labels":
                return { type: powerbi.visuals.SubSelectionStylesType.Text,
                    fontFamily: ref("labels", "fontFamily", this.t("UI_Font", "Font")),
                    fontSize: ref("labels", "fontSize", this.t("Prop_labels_fontSize", "Text size")),
                    fontColor: ref("labels", "color", this.t("UI_TextColor", "Text color")),
                    bold: ref("labels", "bold", this.t("Prop_labels_bold", "Bold")) } as any;
            case "background":
                return { type: powerbi.visuals.SubSelectionStylesType.Shape, fill: ref("background", "color", this.t("Prop_background_color", "Color")) } as any;
        }
        return undefined;
    }

    private getSubSelectionShortcuts(subs: powerbi.visuals.CustomVisualSubSelection[]): powerbi.visuals.VisualSubSelectionShortcuts | undefined {
        const name = subs[0]?.customVisualObjects[0]?.objectName;
        const id = (objectName: string, propertyName: string) => ({ objectName, propertyName });
        const nav = (card: string, fb: string) => ({ type: powerbi.visuals.VisualShortcutType.Navigate, destinationInfo: { cardUid: "Visual-" + card + "_card" }, label: this.t("Obj_" + card, fb) });
        const toggle = (obj: string, prop: string) => ({ type: powerbi.visuals.VisualShortcutType.Toggle, ...id(obj, prop), relatedToggledFormattingIds: [id(obj, prop)],
            disabledLabel: this.t("UI_Hide", "Hide"), enabledLabel: this.t("UI_Show", "Show") });
        switch (name) {
            case "nodes":
                return [{ type: powerbi.visuals.VisualShortcutType.Picker, ...id("order", "nodeOrder"), label: this.t("Prop_order_nodeOrder", "Node order") },
                    { type: powerbi.visuals.VisualShortcutType.Picker, ...id("style", "template"), label: this.t("Prop_style_template", "Template") },
                    { type: powerbi.visuals.VisualShortcutType.Divider }, nav("nodes", "Nodes")] as any;
            case "flows":
                return [{ type: powerbi.visuals.VisualShortcutType.Picker, ...id("flows", "colorBy"), label: this.t("Prop_flows_colorBy", "Color flows by") },
                    { type: powerbi.visuals.VisualShortcutType.Divider }, nav("flows", "Flows")] as any;
            case "labels": return [toggle("labels", "show"), toggle("labels", "flowLabels"), { type: powerbi.visuals.VisualShortcutType.Divider }, nav("labels", "Labels")] as any;
            case "background":
                return [{ type: powerbi.visuals.VisualShortcutType.Reset, relatedResetFormattingIds: [id("background", "color")] }, nav("background", "Background")] as any;
        }
        return undefined;
    }

    // ── Panel de formato ──────────────────────────────────────────────────────

    public getFormattingModel(): powerbi.visuals.FormattingModel {
        const s = this.s;
        const T = (k: string, fb: string) => this.t(k, fb);
        const d = (obj: string, prop: string) => ({ objectName: obj, propertyName: prop });
        const name = (obj: string, prop: string, fb: string) => T(`Prop_${obj}_${prop}`, fb);
        const num = (obj: string, prop: string, fb: string, v: number) => ({ uid: `${obj}_${prop}`, displayName: name(obj, prop, fb), control: { type: powerbi.visuals.FormattingComponent.NumUpDown, properties: { descriptor: d(obj, prop), value: v } } });
        const tog = (obj: string, prop: string, fb: string, v: boolean) => ({ uid: `${obj}_${prop}`, displayName: name(obj, prop, fb), control: { type: powerbi.visuals.FormattingComponent.ToggleSwitch, properties: { descriptor: d(obj, prop), value: v } } });
        const txt = (obj: string, prop: string, fb: string, v: string) => ({ uid: `${obj}_${prop}`, displayName: name(obj, prop, fb), control: { type: powerbi.visuals.FormattingComponent.TextInput, properties: { descriptor: d(obj, prop), value: v, placeholder: "" } } });
        const col = (obj: string, prop: string, fb: string, v: string) => ({ uid: `${obj}_${prop}`, displayName: name(obj, prop, fb),
            control: { type: powerbi.visuals.FormattingComponent.ColorPicker, properties: { descriptor: d(obj, prop), value: { value: v || "" } } } });
        const dd = (obj: string, prop: string, fb: string, v: string, items: [string, string, string][]) => {
            const list = items.map(([value, key, f]) => ({ value, displayName: T(key, f) }));
            return { uid: `${obj}_${prop}`, displayName: name(obj, prop, fb),
                control: { type: powerbi.visuals.FormattingComponent.Dropdown, properties: { descriptor: d(obj, prop), value: list.find(x => x.value === v) ?? list[0], items: list } as any } };
        };
        /** Fuente con el control de Power BI (FontPicker + tamaño en pt + negrita): norma de tipografía de la cartera. */
        const font = (obj: string, family: string, size: number, bold?: boolean, names: [string, string, string] = ["fontFamily", "fontSize", "bold"], label?: [string, string]) => {
            const props: any = { fontFamily: { descriptor: d(obj, names[0]), value: family || FONT_STACK }, fontSize: { descriptor: d(obj, names[1]), value: size } };
            if (bold !== undefined) props.bold = { descriptor: d(obj, names[2]), value: bold };
            return { uid: `${obj}_${names[0]}`, displayName: label ? T(label[0], label[1]) : T("UI_Font", "Font"), control: { type: powerbi.visuals.FormattingComponent.FontControl, properties: props } };
        };
        const descOf = (sl: any) => sl.control.type === powerbi.visuals.FormattingComponent.FontControl
            ? Object.keys(sl.control.properties).map(k => sl.control.properties[k].descriptor) : [sl.control.properties.descriptor];
        const card = (obj: string, fb: string, slices: any[]) => ({
            uid: `${obj}_card`, displayName: T(`Obj_${obj}`, fb), groups: [{ uid: `${obj}_g`, displayName: "", slices }],
            revertToDefaultDescriptors: ([] as any[]).concat(...slices.map(descOf)),
        });
        /** fx (SPEC §3, F04): regla por fila con selector comodín; altConstantValueSelector null guarda el color FIJO a nivel general. */
        const fx = (obj: string, fb: string, v: string) => {
            const c: any = col(obj, "fill", fb, v);
            c.control.properties.descriptor = { ...d(obj, "fill"), instanceKind: powerbi.VisualEnumerationInstanceKinds.ConstantOrRule,
                selector: dataViewWildcard.createDataViewWildcardSelector(dataViewWildcard.DataViewWildcardMatchingOption.InstancesAndTotals),
                altConstantValueSelector: null };
            return c;
        };
        // Color por nodo (los primeros 40 con identidad): selector del propio nodo.
        const selectors = this.nodeSelector;
        const nodeColors = (this.model?.nodes || []).filter(nd => selectors.get(nd.key)).slice(0, 40).map((nd, k) => ({
            uid: `nodes_nodeColor_${k}`, displayName: nd.name,
            control: { type: powerbi.visuals.FormattingComponent.ColorPicker, properties: {
                descriptor: { objectName: "nodes", propertyName: "nodeColor", selector: selectors.get(nd.key) }, value: { value: this.colors.get(nd.key) || "" } } },
        }));
        const tpls: [string, string, string][] = [["report", "Enum_tpl_report", "Report theme"], ["classic", "Enum_tpl_classic", "Classic"],
            ...PRO_STYLES.map(k => [k, "Enum_tpl_" + k, k.charAt(0).toUpperCase() + k.slice(1) + " (Pro)"] as [string, string, string])];


        return { cards: [
            card("style", "Style template", [dd("style", "template", "Template", s.template, tpls), tog("style", "guide", "Setup guide", s.guide),
                tog("style", "copyFormat", "Copy or paste format", s.copyFormat)]),
            card("order", "Sorting", [
                dd("order", "nodeOrder", "Node order", s.nodeOrder, [["model", "Enum_no_model", "Data model"], ["name", "Enum_no_name", "Name"], ["value", "Enum_no_value", "Value"],
                    ["crossings", "Enum_no_crossings", "Minimize crossings (reorders when you filter)"], ["custom", "Enum_no_custom", "Custom (drag nodes up or down)"]]),
                tog("order", "lockLayout", "Lock layout", s.lockLayout),
                dd("order", "blankStage", "Skip stages: empty stage value", s.blankStage, [["blank", "Enum_bs_blank", "Show as (Blank)"], ["skip", "Enum_bs_skip", "Skip the stage"],
                    ["end", "Enum_bs_end", "End the path"]]),
            ]),
            card("clustering", "Node clustering", [
                dd("clustering", "mode", "Group nodes", s.groupMode, [["off", "Enum_gm_off", "Off"], ["small", "Enum_gm_small", "Small nodes"], ["field", "Enum_gm_field", "By field (Pro)"]]),
                num("clustering", "threshold", "Small: below % of the stage", s.groupPct),
                num("clustering", "topN", "Keep the top N per stage (0 = all)", s.groupTopN),
                txt("clustering", "label", "Group label (empty = automatic)", s.groupLabel),
                tog("clustering", "remember", "Remember expanded and collapsed", s.groupRemember),
            ]),
            card("nodes", "Nodes", [
                fx("nodes", "Color (fx)", s.nodeFill),
                ...nodeColors,
                num("nodes", "width", "Width (0 = automatic)", s.nodeWidth),
                num("nodes", "gap", "Space between nodes (0 = automatic)", s.nodeGap),
                dd("nodes", "shape", "Shape", s.nodeShape, [["bar", "Enum_sh_bar", "Bar"], ["rounded", "Enum_sh_rounded", "Rounded"], ["capsule", "Enum_sh_capsule", "Capsule"]]),
            ]),
            card("flows", "Flows", [
                dd("flows", "colorBy", "Color flows by", s.flowColorBy, [["auto", "Enum_cb_auto", "Auto (source)"], ["source", "Enum_cb_source", "Source"],
                    ["target", "Enum_cb_target", "Target"], ["neutral", "Enum_cb_neutral", "Neutral"],
                    ["first", "Enum_cb_first", "First stage (follow each origin)"], ["last", "Enum_cb_last", "Last stage (where each path ends)"]]),
                fx("flows", "Color (fx)", s.flowFill),
                num("flows", "opacity", "Opacity %", s.flowOpacity),
                num("flows", "curvature", "Curvature %", s.flowCurv),
                num("flows", "minWidth", "Minimum ribbon width (px, 0 = off)", s.flowMinWidth),
                dd("flows", "arrows", "Directional arrows", s.arrows, [["auto", "Enum_ar_auto", "Auto (returns and loops)"], ["always", "Enum_ar_always", "Always"], ["off", "Enum_ar_off", "Off"]]),
                dd("flows", "bundle", "Flow bundling", s.flowBundle, [["off", "Enum_bu_off", "Off"], ["skipped", "Enum_bu_skipped", "Skipped stages"]]),
                // Dot flow solo tiene sentido en migración: fuera de ese modo no se ofrece.
                ...(this.migrOn ? [tog("flows", "dotFlow", "Dot flow (Pro): one dot per entity", s.dotFlow),
                    num("flows", "dotSize", "Dot size (px, 0 = automatic)", s.dotSize)] : []),
            ]),
            card("comparison", "Comparison (Pro)", [
                tog("comparison", "ghost", "Comparison mark on ribbons", s.cmpGhost),
                dd("comparison", "labels", "Change in labels", s.cmpLabel, [["pct", "Enum_cl_pct", "Percent"], ["abs", "Enum_cl_abs", "Value"], ["off", "Enum_cl_off", "Off"]]),
                col("comparison", "color", "Mark color (empty = automatic)", s.cmpColor),
                tog("comparison", "explain", "What explains the change", s.cmpExplain),
                num("comparison", "explainCount", "Flows in the explanation", s.cmpExplainN),
            ]),
            card("labels", "Labels", [
                tog("labels", "show", "Node labels", s.labels),
                dd("labels", "content", "Node label content", s.labelContent, [["all", "Enum_lc_all", "Name, value and % of stage"], ["value", "Enum_lc_value", "Name and value"],
                    ["name", "Enum_lc_name", "Name"]]),
                tog("labels", "flowLabels", "Flow labels", s.flowLabels),
                dd("labels", "flowContent", "Flow label content", s.flowContent, [["value", "Enum_fc_value", "Value"], ["both", "Enum_fc_both", "Value and % of source"]]),
                tog("labels", "headers", "Stage headers", s.headers),
                font("labels", s.labelFontFamily, s.labelFontSize, s.labelBold),
                tog("labels", "nameBold", "Bold node names", s.nameBold),
                tog("labels", "headerBold", "Bold stage headers", s.headerBold),
                col("labels", "color", "Text color (empty = automatic)", s.labelColor),
                dd("labels", "units", "Display units", s.labelUnits, [["auto", "Enum_un_auto", "Auto"], ["none", "Enum_un_none", "None"], ["thousands", "Enum_un_thousands", "Thousands"],
                    ["millions", "Enum_un_millions", "Millions"], ["billions", "Enum_un_billions", "Billions"]]),
            ]),
            card("status", "Status line", [
                tog("status", "show", "Show", s.statusShow),
            ]),
            card("smallMultiples", "Small multiples", [
                num("smallMultiples", "columns", "Columns (0 = automatic)", s.smCols),
                num("smallMultiples", "gap", "Space between panels", s.smGap),
                dd("smallMultiples", "scale", "Scale", s.smScale, [["shared", "Enum_sc_shared", "Shared (same width = same value)"], ["independent", "Enum_sc_independent", "Each panel its own"]]),
                font("smallMultiples", s.smTitleFontFamily, s.smTitleSize, s.smTitleBold, ["titleFontFamily", "titleSize", "titleBold"], ["Prop_smallMultiples_titleFontFamily", "Title font"]),
                col("smallMultiples", "titleColor", "Title color (empty = automatic)", s.smTitleColor),
                dd("smallMultiples", "titleAlign", "Title alignment", s.smTitleAlign, [["left", "Enum_al_left", "Left"], ["center", "Enum_al_center", "Center"]]),
                col("smallMultiples", "background", "Panel background", s.smBackground),
                tog("smallMultiples", "border", "Panel border", s.smBorder),
                col("smallMultiples", "borderColor", "Panel border color", s.smBorderColor),
            ]),
            card("accessibility", "Accessibility", [
                dd("accessibility", "highContrast", "High contrast", s.hcMode, [["auto", "Enum_hc_auto", "Automatic (Windows setting)"], ["on", "Enum_hc_on", "On"]]),
                col("accessibility", "focusColor", "Keyboard focus color", s.a11yFocusColor),
                num("accessibility", "focusWidth", "Keyboard focus width", s.a11yFocusWidth),
                num("accessibility", "minTextSize", "Minimum text size", s.minTextSize),
            ]),
            card("background", "Background", [col("background", "color", "Color (empty = style)", s.background),
                tog("background", "transparent", "Transparent (no background)", s.bgTransparent)]),
        ] } as any;
    }
}
