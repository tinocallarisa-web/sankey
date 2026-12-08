/*
 * Copiar y pegar el formato de un visual, común a todos los visuales de TCViz.
 *
 * FUENTE ÚNICA: C:\tcviz\utillaje\comun\plantilla.ts. Cada repo lleva una copia idéntica en src/comun/, puesta por
 * utillaje/sincronizar_comun.py (--pieza plantilla.ts la primera vez). No se edita en el repo del visual.
 *
 * Qué hace: un panel dentro del visual, solo en edición, con el formato como texto. Se copia en un visual y se pega en
 * otro del mismo tipo, en el mismo informe o en otro. No usa permisos ni red ni archivos (privileges sigue vacío).
 *
 * Reglas:
 *  - Viaja el aspecto (colores, fuentes, tamaños, disposición). No viajan textos, reglas fx ni lo que cambia la cifra
 *    o su lectura (unidades, umbrales, periodos, "menos es mejor"): cada visual lo excluye con `fuera`.
 *  - Solo se aceptan propiedades que existen en el panel de formato, con su tipo y su rango. Lo demás se ignora.
 *  - persistProperties solo tras el clic en Apply, y en una sola llamada.
 *
 * Comprobado en Desktop el 04-12-2026 (utillaje/notas/plantillas-formato-estudio.md):
 *  - Los colores se leen como { solid: { color } } pero se guardan como TEXTO. Guardarlos como se leen no da error:
 *    deja la propiedad vacía.
 *  - `replace` sustituye el objeto entero, así que hay que volver a meter lo que no viaja (textos, umbrales…).
 *
 * Uso (ver KPI Card):
 *   const spec = especificarFormato(model.cards, ["style.guide", "status.lowThreshold"]);
 *   this.panelFormato = this.panelFormato || crearPanelFormato({ visual, nombre, locale, spec, objetos, aplicar, cerrar });
 *   root.appendChild(this.panelFormato.el);      // el mismo elemento en cada render: no se pierde lo pegado
 */

export const PLANTILLA_VERSION = "1.1.0";

type Tipo = "color" | "numero" | "si" | "lista" | "fuente";
export interface PropiedadFormato { tipo: Tipo; min?: number; max?: number; valores?: string[]; }
export type EspecificacionFormato = Record<string, Record<string, PropiedadFormato>>;
type Objetos = Record<string, Record<string, any>>;

export interface CambiosFormato {
    replace?: { objectName: string; selector: null; properties: Record<string, any> }[];
    remove?: { objectName: string; selector: null; properties: Record<string, any> }[];
}
export interface FormatoLeido { error?: "texto" | "visual"; de?: string; objetos: Objetos; puestas: number; ignoradas: number; }

const tiene = (o: any, k: string): boolean => !!o && Object.prototype.hasOwnProperty.call(o, k);
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const MAX_TEXTO = 100000;

/**
 * Lista blanca sacada del propio panel de formato. `fuera`: "objeto" u "objeto.propiedad". Los textos nunca entran.
 * `listas`: valores de los desplegables que los toman de capabilities.json (AutoDropdown), como "objeto.propiedad".
 */
export function especificarFormato(cards: any[], fuera: string[], listas: Record<string, string[]> = {}): EspecificacionFormato {
    const out: EspecificacionFormato = {};
    for (const c of cards || []) {
        if (fuera.indexOf(c.name) >= 0) continue;
        const slices: any[] = (c.slices || []).concat(...(c.groups || []).map((g: any) => g.slices || []));
        if (c.topLevelSlice) slices.push(c.topLevelSlice);
        for (const s of slices) {
            if (!s || !s.name || fuera.indexOf(c.name + "." + s.name) >= 0) continue;
            const p: PropiedadFormato | null = tiene(listas, c.name + "." + s.name)
                ? { tipo: "lista", valores: listas[c.name + "." + s.name] } : propiedad(s);
            if (p) (out[c.name] = out[c.name] || {})[s.name] = p;
        }
    }
    return out;
}

function propiedad(s: any): PropiedadFormato | null {
    if (Array.isArray(s.items)) return { tipo: "lista", valores: s.items.map((i: any) => String(i.value)) };
    if (s.type === "AlignmentGroup") return { tipo: "lista", valores: ["left", "center", "right"] };
    if (s.type === "FontPicker") return { tipo: "fuente" };
    if (s.type === "ColorPicker") return { tipo: "color" };
    if (typeof s.value === "boolean") return { tipo: "si" };
    if (typeof s.value === "number") return { tipo: "numero", min: s.options?.minValue?.value, max: s.options?.maxValue?.value };
    return null;
}

/** Valor limpio para guardar, o undefined si no vale. Acepta el color como lo da Power BI y como texto. */
function limpiar(v: any, p: PropiedadFormato): any {
    switch (p.tipo) {
        case "si": return typeof v === "boolean" ? v : undefined;
        case "lista": return (p.valores || []).indexOf(String(v)) >= 0 ? v : undefined;
        case "color": { const c = colorTexto(v); return typeof c === "string" && HEX.test(c) ? c : undefined; }
        case "fuente": return typeof v === "string" && v.length > 0 && v.length <= 200 && !/[;{}<>\\\r\n]/.test(v) ? v : undefined;
        default:
            if (typeof v !== "number" || !isFinite(v)) return undefined;
            return Math.max(p.min ?? -Infinity, Math.min(p.max ?? Infinity, v));
    }
}
const colorTexto = (v: any): any => v && typeof v === "object" && v.solid ? v.solid.color : v;

/** El formato del visual como texto: solo lo que el autor ha cambiado. */
export function copiarFormato(visual: string, objetos: Objetos | undefined, spec: EspecificacionFormato): string {
    const out: Objetos = {};
    for (const o of Object.keys(spec)) for (const p of Object.keys(spec[o])) {
        if (!tiene(objetos, o) || !tiene(objetos![o], p)) continue;
        const v = limpiar(objetos![o][p], spec[o][p]);
        if (v !== undefined) (out[o] = out[o] || {})[p] = v;
    }
    return JSON.stringify({ tcviz: 1, visual, objects: out });
}

export function leerFormato(texto: string, visual: string, spec: EspecificacionFormato): FormatoLeido {
    const r: FormatoLeido = { objetos: {}, puestas: 0, ignoradas: 0 };
    let j: any = null;
    if (texto.length <= MAX_TEXTO) { try { j = JSON.parse(texto); } catch (_) { j = null; } }
    if (!j || typeof j !== "object" || j.tcviz !== 1 || typeof j.visual !== "string" || !j.objects || typeof j.objects !== "object") {
        r.error = "texto"; return r;
    }
    if (j.visual !== visual) { r.error = "visual"; r.de = j.visual.slice(0, 40); return r; }
    let total = 0;
    for (const o of Object.keys(j.objects)) total += j.objects[o] && typeof j.objects[o] === "object" ? Object.keys(j.objects[o]).length : 1;
    for (const o of Object.keys(spec)) for (const p of Object.keys(spec[o])) {
        if (!tiene(j.objects, o) || !tiene(j.objects[o], p)) continue;
        const v = limpiar(j.objects[o][p], spec[o][p]);
        if (v === undefined) continue;
        (r.objetos[o] = r.objetos[o] || {})[p] = v;
        r.puestas++;
    }
    r.ignoradas = total - r.puestas;
    return r;
}

/**
 * Cambios para dejar el visual con el formato pegado: lo que la plantilla no trae vuelve a su valor por defecto (si no,
 * quedaría una mezcla de los dos) y lo que no viaja se conserva. `extra`: propiedades que el visual cambia a la vez.
 */
export function cambiosFormato(nuevo: Objetos, actual: Objetos | undefined, spec: EspecificacionFormato, extra: Objetos = {}): CambiosFormato {
    const replace: NonNullable<CambiosFormato["replace"]> = [], remove: NonNullable<CambiosFormato["remove"]> = [];
    const nombres = Object.keys(spec).concat(Object.keys(extra).filter(o => !tiene(spec, o)));
    for (const o of nombres) {
        const viejo = (tiene(actual, o) && actual![o]) || {}, props: Record<string, any> = {}, sobra: Record<string, any> = {};
        for (const p of Object.keys(viejo)) {
            if (tiene(spec[o], p)) sobra[p] = colorTexto(viejo[p]); else props[p] = colorTexto(viejo[p]);
        }
        Object.assign(props, nuevo[o] || {}, extra[o] || {});
        if (nuevo[o] || extra[o]) replace.push({ objectName: o, selector: null, properties: props });
        else if (Object.keys(sobra).length) remove.push({ objectName: o, selector: null, properties: sobra });
    }
    const c: CambiosFormato = {};
    if (replace.length) c.replace = replace;
    if (remove.length) c.remove = remove;
    return c;
}

// ── Panel ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface OpcionesPanelFormato {
    /** Identificador estable del tipo de visual: va dentro del texto copiado. No cambiarlo nunca. */
    visual: string;
    /** Nombre que ve el usuario, p. ej. "KPI Card Pro". */
    nombre: string;
    locale: string;
    spec: () => EspecificacionFormato;
    objetos: () => Objetos | undefined;
    aplicar: (nuevo: Objetos) => void;
    cerrar: () => void;
}
export interface PanelFormato {
    el: HTMLDivElement;
    /** Colores del tema de alto contraste, o null. Llamar en cada render. */
    colores: (hc: { fondo: string; texto: string; borde: string } | null) => void;
}

export function crearPanelFormato(o: OpcionesPanelFormato): PanelFormato {
    const tx = textosFormato(o.locale);
    const nodo = <K extends keyof HTMLElementTagNameMap>(t: K, css: string, texto = ""): HTMLElementTagNameMap[K] => {
        const e = document.createElement(t); e.style.cssText = css; if (texto) e.textContent = texto; return e;
    };
    const FUENTE = "'Segoe UI', wf_segoe-ui_normal, helvetica, arial, sans-serif";
    const el = nodo("div", "position:absolute;left:8px;right:8px;bottom:8px;max-height:calc(100% - 16px);overflow:auto;"
        + "border:1px solid;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,0.18);padding:10px 12px;box-sizing:border-box;"
        + `z-index:21;font:12px/1.4 ${FUENTE};text-align:left;cursor:default;`);
    el.className = "tcviz-formato";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", tx.titulo);
    // Lo que pasa en el panel no selecciona datos, no abre el menú del visual ni dispara sus atajos de teclado.
    for (const ev of ["click", "mousedown", "pointerdown", "contextmenu", "keydown", "keyup"]) el.addEventListener(ev, e => e.stopPropagation());
    el.addEventListener("keydown", e => { if (e.key === "Escape") o.cerrar(); });

    const cab = nodo("div", "display:flex;align-items:center;gap:8px;margin-bottom:4px;");
    const titulo = nodo("div", "font-weight:700;flex:1;", tx.titulo);
    const x = nodo("button", "border:none;background:transparent;color:inherit;cursor:pointer;font-size:13px;", "✕");
    x.type = "button"; x.title = tx.cerrar; x.setAttribute("aria-label", tx.cerrar);
    x.addEventListener("click", () => o.cerrar());
    cab.append(titulo, x);

    const nota = nodo("div", "margin-bottom:8px;", tx.nota);
    const BOTON = `font:600 12px ${FUENTE};border-radius:4px;padding:3px 12px;cursor:pointer;border:1px solid;`;
    const copiar = nodo("button", BOTON, tx.copiar); copiar.type = "button";
    const caja = nodo("textarea", "display:block;width:100%;height:46px;margin:8px 0;box-sizing:border-box;resize:none;"
        + "font:11px Consolas,monospace;border:1px solid;border-radius:4px;padding:4px 6px;");
    caja.placeholder = tx.pegar; caja.setAttribute("aria-label", tx.pegar); caja.spellcheck = false; caja.autocomplete = "off";
    const pie = nodo("div", "display:flex;align-items:center;gap:8px;");
    const estado = nodo("div", "flex:1;min-width:0;"); estado.setAttribute("role", "status");
    const aplicar = nodo("button", BOTON, tx.aplicar); aplicar.type = "button";
    pie.append(estado, aplicar);
    el.append(cab, nota, copiar, caja, pie);

    let leido: FormatoLeido | null = null;
    const activar = (si: boolean): void => { aplicar.disabled = !si; aplicar.style.opacity = si ? "1" : "0.45"; aplicar.style.cursor = si ? "pointer" : "default"; };
    const revisar = (): void => {
        const t = caja.value.trim();
        leido = t ? leerFormato(t, o.visual, o.spec()) : null;
        activar(!!leido && !leido.error);
        estado.textContent = !leido ? "" : leido.error === "texto" ? tx.malo
            : leido.error === "visual" ? tx.otro.replace("{0}", String(leido.de))
            : (leido.ignoradas ? tx.listoMenos : tx.listo).replace("{0}", String(leido.puestas)).replace("{1}", String(leido.ignoradas));
    };
    activar(false);
    caja.addEventListener("input", revisar);
    copiar.addEventListener("click", () => {
        const antes = caja.value;
        caja.value = copiarFormato(o.visual, o.objetos(), o.spec());
        caja.focus(); caja.select();
        let bien = false;
        try { bien = document.execCommand("copy"); } catch (_) { bien = false; }
        if (bien) { caja.value = antes; revisar(); copiar.focus(); }
        else { leido = null; activar(false); }          // el texto se queda seleccionado para copiarlo a mano
        estado.textContent = bien ? tx.copiado.replace("{0}", o.nombre) : tx.manual;
    });
    aplicar.addEventListener("click", () => {
        if (!leido || leido.error) return;
        const n = leido.objetos;
        caja.value = ""; revisar();
        o.aplicar(n);
    });

    const colores: PanelFormato["colores"] = hc => {
        const azul = hc ? hc.borde : "#2B6CB0", fondo = hc ? hc.fondo : "#FFFFFF", texto = hc ? hc.texto : "#252423";
        el.style.background = fondo; el.style.color = texto; el.style.borderColor = azul;
        titulo.style.color = azul; nota.style.color = hc ? texto : "#605E5C";
        caja.style.background = fondo; caja.style.color = texto; caja.style.borderColor = hc ? texto : "#8A8886";
        copiar.style.background = fondo; copiar.style.color = azul; copiar.style.borderColor = azul;
        aplicar.style.background = azul; aplicar.style.color = fondo; aplicar.style.borderColor = azul;
    };
    colores(null);
    return { el, colores };
}

// ── Textos (12 idiomas) ─────────────────────────────────────────────────────────────────────────────────────────────

interface Textos {
    titulo: string; nota: string; copiar: string; copiado: string; manual: string; pegar: string; aplicar: string;
    listo: string; listoMenos: string; malo: string; otro: string; cerrar: string;
}
const T: Record<string, Textos> = {
    "en": { titulo: "Copy or paste format", nota: "Colors, fonts, sizes and layout. Not included: data, texts, fx rules, number settings and Power BI’s General tab (title, spacing, background, border). Theme colors are pasted as fixed colors.",
        copiar: "Copy this format", copiado: "Copied. Paste it here in another {0}.", manual: "Press Ctrl+C to copy the selected text.", pegar: "Paste a copied format here (Ctrl+V)",
        aplicar: "Apply", listo: "Settings ready: {0}. Apply replaces the current look.", listoMenos: "Settings ready: {0}. Not recognized and skipped: {1}.",
        malo: "This text is not a copied format.", otro: "This format comes from another visual ({0}).", cerrar: "Close" },
    "es": { titulo: "Copiar o pegar formato", nota: "Colores, fuentes, tamaños y disposición. No incluye datos, textos, reglas fx, ajustes de los números ni la pestaña General de Power BI (título, espaciado, fondo, borde). Los colores del tema se pegan como colores fijos.",
        copiar: "Copiar este formato", copiado: "Copiado. Pégalo aquí en otro {0}.", manual: "Pulsa Ctrl+C para copiar el texto seleccionado.", pegar: "Pega aquí un formato copiado (Ctrl+V)",
        aplicar: "Aplicar", listo: "Ajustes listos: {0}. Al aplicar se sustituye el aspecto actual.", listoMenos: "Ajustes listos: {0}. No reconocidos y omitidos: {1}.",
        malo: "Este texto no es un formato copiado.", otro: "Este formato es de otro objeto visual ({0}).", cerrar: "Cerrar" },
    "fr": { titulo: "Copier ou coller la mise en forme", nota: "Couleurs, polices, tailles et disposition. Non inclus : données, textes, règles fx, réglages des nombres et onglet Général de Power BI (titre, espacement, arrière-plan, bordure). Les couleurs du thème sont collées comme couleurs fixes.",
        copiar: "Copier cette mise en forme", copiado: "Copié. Collez-la ici dans un autre {0}.", manual: "Appuyez sur Ctrl+C pour copier le texte sélectionné.", pegar: "Collez ici une mise en forme copiée (Ctrl+V)",
        aplicar: "Appliquer", listo: "Réglages prêts : {0}. Appliquer remplace l’aspect actuel.", listoMenos: "Réglages prêts : {0}. Non reconnus et ignorés : {1}.",
        malo: "Ce texte n’est pas une mise en forme copiée.", otro: "Cette mise en forme provient d’un autre visuel ({0}).", cerrar: "Fermer" },
    "de": { titulo: "Format kopieren oder einfügen", nota: "Farben, Schriftarten, Größen und Anordnung. Nicht enthalten: Daten, Texte, fx-Regeln, Zahleneinstellungen und die Power BI-Registerkarte „Allgemein“ (Titel, Abstand, Hintergrund, Rahmen). Designfarben werden als feste Farben eingefügt.",
        copiar: "Dieses Format kopieren", copiado: "Kopiert. Hier in einem anderen {0} einfügen.", manual: "Drücken Sie Strg+C, um den markierten Text zu kopieren.", pegar: "Kopiertes Format hier einfügen (Strg+V)",
        aplicar: "Anwenden", listo: "Bereite Einstellungen: {0}. Beim Anwenden wird das aktuelle Aussehen ersetzt.", listoMenos: "Bereite Einstellungen: {0}. Nicht erkannt und übersprungen: {1}.",
        malo: "Dieser Text ist kein kopiertes Format.", otro: "Dieses Format stammt aus einem anderen Visual ({0}).", cerrar: "Schließen" },
    "it": { titulo: "Copia o incolla formato", nota: "Colori, caratteri, dimensioni e disposizione. Non inclusi: dati, testi, regole fx, impostazioni dei numeri e la scheda Generale di Power BI (titolo, spaziatura, sfondo, bordo). I colori del tema vengono incollati come colori fissi.",
        copiar: "Copia questo formato", copiado: "Copiato. Incollalo qui in un altro {0}.", manual: "Premi Ctrl+C per copiare il testo selezionato.", pegar: "Incolla qui un formato copiato (Ctrl+V)",
        aplicar: "Applica", listo: "Impostazioni pronte: {0}. Applica sostituisce l’aspetto attuale.", listoMenos: "Impostazioni pronte: {0}. Non riconosciute e ignorate: {1}.",
        malo: "Questo testo non è un formato copiato.", otro: "Questo formato proviene da un altro oggetto visivo ({0}).", cerrar: "Chiudi" },
    "pt-BR": { titulo: "Copiar ou colar formato", nota: "Cores, fontes, tamanhos e disposição. Não inclui dados, textos, regras fx, configurações dos números nem a guia Geral do Power BI (título, espaçamento, tela de fundo, borda). As cores do tema são coladas como cores fixas.",
        copiar: "Copiar este formato", copiado: "Copiado. Cole aqui em outro {0}.", manual: "Pressione Ctrl+C para copiar o texto selecionado.", pegar: "Cole aqui um formato copiado (Ctrl+V)",
        aplicar: "Aplicar", listo: "Configurações prontas: {0}. Aplicar substitui a aparência atual.", listoMenos: "Configurações prontas: {0}. Não reconhecidas e ignoradas: {1}.",
        malo: "Este texto não é um formato copiado.", otro: "Este formato é de outro visual ({0}).", cerrar: "Fechar" },
    "pt-PT": { titulo: "Copiar ou colar formato", nota: "Cores, tipos de letra, tamanhos e disposição. Não inclui dados, textos, regras fx, definições dos números nem o separador Geral do Power BI (título, espaçamento, fundo, limite). As cores do tema são coladas como cores fixas.",
        copiar: "Copiar este formato", copiado: "Copiado. Cole-o aqui noutro {0}.", manual: "Prima Ctrl+C para copiar o texto selecionado.", pegar: "Cole aqui um formato copiado (Ctrl+V)",
        aplicar: "Aplicar", listo: "Definições prontas: {0}. Aplicar substitui o aspeto atual.", listoMenos: "Definições prontas: {0}. Não reconhecidas e ignoradas: {1}.",
        malo: "Este texto não é um formato copiado.", otro: "Este formato é de outro elemento visual ({0}).", cerrar: "Fechar" },
    "nl": { titulo: "Opmaak kopiëren of plakken", nota: "Kleuren, lettertypen, grootten en indeling. Niet inbegrepen: gegevens, teksten, fx-regels, getalinstellingen en het tabblad Algemeen van Power BI (titel, afstand, achtergrond, rand). Themakleuren worden als vaste kleuren geplakt.",
        copiar: "Deze opmaak kopiëren", copiado: "Gekopieerd. Plak de opmaak hier in een andere {0}.", manual: "Druk op Ctrl+C om de geselecteerde tekst te kopiëren.", pegar: "Plak hier een gekopieerde opmaak (Ctrl+V)",
        aplicar: "Toepassen", listo: "Instellingen gereed: {0}. Toepassen vervangt het huidige uiterlijk.", listoMenos: "Instellingen gereed: {0}. Niet herkend en overgeslagen: {1}.",
        malo: "Deze tekst is geen gekopieerde opmaak.", otro: "Deze opmaak komt uit een andere visual ({0}).", cerrar: "Sluiten" },
    "pl": { titulo: "Kopiuj lub wklej format", nota: "Kolory, czcionki, rozmiary i układ. Bez danych, tekstów, reguł fx, ustawień liczb i karty Ogólne usługi Power BI (tytuł, odstępy, tło, obramowanie). Kolory motywu są wklejane jako kolory stałe.",
        copiar: "Kopiuj ten format", copiado: "Skopiowano. Wklej tutaj w innej wizualizacji {0}.", manual: "Naciśnij Ctrl+C, aby skopiować zaznaczony tekst.", pegar: "Wklej tutaj skopiowany format (Ctrl+V)",
        aplicar: "Zastosuj", listo: "Gotowe ustawienia: {0}. Zastosowanie zastąpi obecny wygląd.", listoMenos: "Gotowe ustawienia: {0}. Nierozpoznane i pominięte: {1}.",
        malo: "Ten tekst nie jest skopiowanym formatem.", otro: "Ten format pochodzi z innej wizualizacji ({0}).", cerrar: "Zamknij" },
    "ja": { titulo: "書式のコピーと貼り付け", nota: "色、フォント、サイズ、レイアウトが対象です。データ、テキスト、fx ルール、数値の設定、Power BI の [全般] タブ (タイトル、間隔、背景、枠線) は含まれません。テーマの色は固定色として貼り付けられます。",
        copiar: "この書式をコピー", copiado: "コピーしました。別の {0} のここに貼り付けてください。", manual: "Ctrl+C を押して、選択したテキストをコピーしてください。", pegar: "コピーした書式をここに貼り付け (Ctrl+V)",
        aplicar: "適用", listo: "適用できる設定: {0}。適用すると現在の外観が置き換わります。", listoMenos: "適用できる設定: {0}。認識できず無視: {1}。",
        malo: "このテキストはコピーした書式ではありません。", otro: "この書式は別のビジュアルのものです ({0})。", cerrar: "閉じる" },
    "ko": { titulo: "서식 복사 또는 붙여넣기", nota: "색, 글꼴, 크기 및 레이아웃이 포함됩니다. 데이터, 텍스트, fx 규칙, 숫자 설정 및 Power BI의 일반 탭(제목, 간격, 배경, 테두리)은 포함되지 않습니다. 테마 색은 고정 색으로 붙여넣습니다.",
        copiar: "이 서식 복사", copiado: "복사했습니다. 다른 {0}의 여기에 붙여넣으세요.", manual: "Ctrl+C를 눌러 선택한 텍스트를 복사하세요.", pegar: "복사한 서식을 여기에 붙여넣기(Ctrl+V)",
        aplicar: "적용", listo: "준비된 설정: {0}. 적용하면 현재 모양이 바뀝니다.", listoMenos: "준비된 설정: {0}. 인식하지 못해 건너뜀: {1}.",
        malo: "이 텍스트는 복사한 서식이 아닙니다.", otro: "이 서식은 다른 시각적 개체의 서식입니다({0}).", cerrar: "닫기" },
    "zh": { titulo: "复制或粘贴格式", nota: "包括颜色、字体、大小和布局。不包括数据、文本、fx 规则、数字设置以及 Power BI 的“常规”选项卡（标题、间距、背景、边框）。主题颜色将粘贴为固定颜色。",
        copiar: "复制此格式", copiado: "已复制。请在另一个 {0} 的此处粘贴。", manual: "按 Ctrl+C 复制所选文本。", pegar: "在此处粘贴已复制的格式 (Ctrl+V)",
        aplicar: "应用", listo: "可应用的设置：{0}。应用后将替换当前外观。", listoMenos: "可应用的设置：{0}。无法识别并已跳过：{1}。",
        malo: "此文本不是已复制的格式。", otro: "此格式来自其他视觉对象 ({0})。", cerrar: "关闭" }
};

export function textosFormato(locale: string): Textos {
    const l = String(locale || "en").toLowerCase(), base = l.split("-")[0];
    if (base === "pt") return l === "pt-pt" ? T["pt-PT"] : T["pt-BR"];
    return T[base] || T["en"];
}
