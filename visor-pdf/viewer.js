import { createChat, MODEL } from "./chat.js";
import * as pdfjsLib from "./vendor/pdfjs/pdf.min.mjs";
// pdf_viewer.mjs lee globalThis.pdfjsLib, así que tiene que cargarse después.
const { EventBus, PDFFindController, PDFLinkService, PDFViewer, GenericL10n } =
  await import("./vendor/pdfjs/pdf_viewer.mjs");

const { AnnotationEditorType: Mode, AnnotationEditorParamsType: Param, AnnotationMode } = pdfjsLib;
const VENDOR = new URL("./vendor/pdfjs/", import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + "pdf.worker.min.mjs";

// ---------- Aspecto, idioma y archivo ----------

// `file` va siempre al final y sin codificar (lo pone la regla de background.js).
const [, before, rawFile] = location.search.match(/^(.*?)(?:[?&]file=(.*))?$/);
const isEdge = navigator.userAgentData?.brands.some(b => b.brand === "Microsoft Edge");
const skin = new URLSearchParams(before).get("skin") ?? (isEdge ? "edge" : "chrome");
const edge = skin === "edge";
document.documentElement.classList.add(edge ? "edge" : "chrome");

const spanish = navigator.language.startsWith("es");
document.documentElement.lang = spanish ? "es" : "en";
/** Texto según el idioma del navegador. */
const t = (es, en) => (spanish ? es : en);

// ---------- Utilidades de DOM ----------

const $ = id => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.filter(c => c != null));
  return el;
}

function icon(name) {
  const el = h("i", { class: "ico" });
  setIcon(el, name);
  return el;
}
function setIcon(el, name) {
  el.style.maskImage = `url("icons/${edge ? "e" : "c"}-${name}.svg")`;
}

function btn(id, iconName, title, onclick, extra = {}) {
  return h("button", { id, class: "btn", title, "aria-label": title, onclick, ...extra }, icon(iconName));
}
const sep = (cls = "") => h("div", { class: `sep ${cls}` });

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 3500);
}

/** Abre un menú flotante pegado a `anchor`; se cierra solo al hacer clic fuera. */
function popup(anchor, cls, align, ...children) {
  const el = h("div", { class: `menu ${cls}`, popover: "auto" }, ...children);
  document.body.append(el);
  anchor.classList.add("open");
  el.addEventListener("toggle", e => {
    if (e.newState !== "closed") return;
    anchor.classList.remove("open");
    el.remove();
  });
  el.showPopover();
  const a = anchor.getBoundingClientRect();
  const left = { left: a.left, right: a.right - el.offsetWidth, edge: innerWidth - el.offsetWidth - 4 }[align];
  el.style.left = `${Math.max(4, Math.min(left, innerWidth - el.offsetWidth - 1))}px`;
  el.style.top = `${a.bottom}px`;
  return el;
}

function menuItem(label, onclick, { checked, iconName } = {}) {
  const mark = checked ? icon(edge ? "checkmark" : "check") : iconName ? icon(iconName) : h("i", { class: "ico", style: "background:none" });
  return h("button", { onclick: e => { e.currentTarget.closest(".menu").hidePopover(); onclick(); } }, mark, label);
}

function dialog(title, ...children) {
  const d = h("dialog", { class: "box", onclose: () => d.remove() }, h("h2", {}, title), ...children);
  document.body.append(d);
  d.showModal();
  return d;
}

// ---------- Visor ----------

const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus });
const findController = new PDFFindController({
  eventBus,
  // Reasignar la página actual la recoloca arriba del todo: solo se cambia si es otra.
  linkService: {
    get pagesCount() { return linkService.pagesCount; },
    get page() { return linkService.page; },
    set page(n) { if (n !== linkService.page) linkService.page = n; },
  },
});
const container = $("viewerContainer");
const viewer = new PDFViewer({
  container,
  eventBus,
  linkService,
  findController,
  l10n: new GenericL10n("en-US"),
  imageResourcesPath: VENDOR + "images/",
  annotationEditorMode: Mode.NONE,
  annotationEditorHighlightColors: "yellow=#FFF066,green=#7DF066,blue=#8FDEF9,pink=#F799D1,red=#EB4949",
});
linkService.setViewer(viewer);

// Al buscar, los originales solo desplazan la página si el resultado no está a la vista.
const scrollToMatch = findController.scrollMatchIntoView.bind(findController);
findController.scrollMatchIntoView = params => {
  const { selected } = findController;
  const r = params.element?.getBoundingClientRect();
  const box = container.getBoundingClientRect();
  const current = params.pageIndex === selected.pageIdx && params.matchIndex === selected.matchIdx;
  if (current && r && r.top >= box.top && r.bottom <= box.bottom) findController._scrollMatches = false;
  else scrollToMatch(params);
};
document.documentElement.style.setProperty("--placeholder", JSON.stringify(t("Escribe aquí…", "Type here…")));

let pdf = null;
let uiManager = null;
let fileName = "documento.pdf";
let dirty = false;
let tool = null; // null | "ink" | "highlight" | "text" | "eraser"
let annotationsHidden = false;
let saveHandle = null;
let textOnly = false; // Edge: resaltar solo texto

const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
function zoom(direction) {
  const now = viewer.currentScale;
  const next = direction > 0 ? ZOOMS.find(z => z > now + 0.005) : ZOOMS.findLast(z => z < now - 0.005);
  if (next) viewer.currentScale = next;
}

let fitted = null;
function toggleFit() {
  // Chrome empieza ajustando a la página; Edge, al ancho.
  const order = edge ? ["page-width", "page-fit"] : ["page-fit", "page-width"];
  fitted = fitted === order[0] ? order[1] : order[0];
  viewer.currentScaleValue = fitted;
  if (!edge) setIcon($("fit").firstChild, fitted === "page-fit" ? "fit_page_width" : "fit_page_height");
}

function rotate() {
  viewer.pagesRotation = (viewer.pagesRotation + (edge ? 90 : 270)) % 360;
}
function toggleTwoPages() {
  viewer.spreadMode = viewer.spreadMode === 1 ? 0 : 1;
}
function present() {
  document.documentElement.requestFullscreen();
}
document.addEventListener("fullscreenchange", () => {
  if (!edge) viewer.currentScaleValue = document.fullscreenElement ? "page-fit" : "1";
});

function toggleAnnotations() {
  annotationsHidden = !annotationsHidden;
  if (annotationsHidden) setTool(null);
  document.documentElement.classList.toggle("hide-annotations", annotationsHidden);
  // Las anotaciones propias del PDF se pintan en el lienzo: hay que redibujarlo.
  for (const page of viewer._pages) page.reset();
  viewer.update();
}
/** Hace que las páginas se dibujen sin anotaciones mientras estén ocultas. */
function hookRender(page) {
  const render = page.render.bind(page);
  page.render = params =>
    render(annotationsHidden && params.intent !== "print" ? { ...params, annotationMode: AnnotationMode.DISABLE } : params);
}

// ---------- Herramientas de anotación ----------

const style = {
  ink: { color: edge ? "#004DE6" : "#000000", size: edge ? 2 : 3 },
  highlight: { color: edge ? "#FFF066" : "#FAD1CD", size: edge ? 15 : 12 },
  text: { color: "#000000", size: 12 },
};
const MODES = { ink: Mode.INK, highlight: Mode.HIGHLIGHT, text: Mode.FREETEXT, eraser: Mode.INK };
const PARAMS = {
  ink: [Param.INK_COLOR, Param.INK_THICKNESS],
  highlight: [Param.HIGHLIGHT_COLOR, Param.HIGHLIGHT_THICKNESS],
  text: [Param.FREETEXT_COLOR, Param.FREETEXT_SIZE],
};

function applyStyle() {
  // En Edge el icono de la herramienta activa se pinta de su color.
  if (edge && PARAMS[tool]) $(tool).style.setProperty("--tint", style[tool].color);
  if (!PARAMS[tool] || !uiManager) return;
  uiManager.updateParams(PARAMS[tool][0], style[tool].color);
  uiManager.updateParams(PARAMS[tool][1], style[tool].size);
}

function setTool(next) {
  if (!pdf) return;
  if (next && annotationsHidden) toggleAnnotations();
  tool = next;
  document.documentElement.classList.toggle("erasing", tool === "eraser");
  document.documentElement.classList.toggle("freehand", edge && tool === "highlight" && !textOnly);
  uiManager?.unselectAll();
  const mode = tool ? MODES[tool] : Mode.NONE;
  if (viewer.annotationEditorMode === mode) applyStyle();
  else viewer.annotationEditorMode = { mode };
  for (const id of ["highlight", "ink", "eraser", "text"]) {
    const on = edge ? tool === id : id === "text" ? tool === "text" : id === "ink" && tool && tool !== "text";
    $(id)?.classList.toggle("on", !!on);
    $(id)?.setAttribute("aria-pressed", !!on);
  }
  if (!edge) renderPanel();
}
const toggleTool = name => setTool(tool === name ? null : name);
eventBus.on("annotationeditormodechanged", applyStyle);
eventBus.on("annotationeditoruimanager", e => (uiManager = e.uiManager));

// Goma: borra (se puede deshacer) la anotación que haya bajo el puntero.
function eraseAt(e) {
  for (const page of viewer._pages) {
    for (const editor of [...uiManager.getEditors(page.id - 1)]) {
      const r = editor.div?.getBoundingClientRect();
      if (r?.width && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        uiManager.setSelected(editor);
        uiManager.delete();
      }
    }
  }
}
for (const type of ["pointerdown", "pointermove", "pointerup"]) {
  container.addEventListener(type, e => {
    if (tool !== "eraser" || !e.target.closest("#viewer")) return;
    e.stopPropagation();
    if (type === "pointerdown") e.preventDefault();
    if (type !== "pointerup" && e.buttons === 1) eraseAt(e);
  }, true);
}

// Con «solo texto», no se empieza un trazo libre fuera del texto.
container.addEventListener("pointerdown", e => {
  if (edge && tool === "highlight" && textOnly && e.target.matches(".textLayer, .endOfContent")) e.stopPropagation();
}, true);

function swatches(name, colors, cols, onpick) {
  const el = h("div", { class: "swatches", style: `--cols:${cols}` });
  for (const c of colors) {
    el.append(h("button", {
      class: `swatch${style[name].color === c ? " on" : ""}`, style: `--c:${c}`, title: c, "aria-label": c,
      onclick: e => {
        style[name].color = c;
        el.querySelector(".on")?.classList.remove("on");
        e.currentTarget.classList.add("on");
        if (tool !== name) setTool(name);
        applyStyle();
        onpick?.();
      },
    }));
  }
  return el;
}

const EDGE_INK = "#000000 #58595B #808285 #A7A9AC #D1D3D4 #FFFFFF #B31564 #E61B1B #FF5500 #FFAA00 #FFCE00 #FFE600 #A2E61B #26E600 #008055 #00AACC #004DE6 #3D00B8 #6600CC #600080 #F7D7C4 #BB9167 #8E562E #613D30 #FF80FF #FFC680 #FFFF80 #80FF9E #80D6FF #BCB3FF".split(" ");
const EDGE_HIGHLIGHT = "#FFF066 #7DF066 #8FDEF9 #F799D1 #EB4949".split(" ");
const CHROME_INK = "#000000 #5F6368 #9AA0A6 #DADCE0 #FFFFFF #F28B82 #FDD663 #81C995 #8AB4F8 #EEC9AE #EA4335 #FBBC04 #34A853 #4285F4 #E2A185 #C5221F #F29900 #188038 #1967D2 #885945".split(" ");
// Tonos que se ven en pantalla: el original pinta el color con transparencia.
const CHROME_HIGHLIGHT = "#FAD1CD #FEEFC1 #AEDCBA #B3CEFB #FFDFCC #F0ACA8 #F1FA99 #A8F4CF #BAC9FF #FFC19E".split(" ");
const CHROME_TEXT = "#000000 #5F6368 #9AA0A6 #DADCE0 #FFFFFF #F28B82 #FDD663 #81C995 #78D9EC #8AB4F8 #E94235 #FBBC04 #34A853 #24C1E0 #4285F4 #C5221F #D56E0C #188038 #12A4AF #1967D2".split(" ");

/** Edge: desplegable de color y grosor. Las posiciones están medidas en el original. */
function edgePalette(name, anchor) {
  const ink = name === "ink";
  const at = top => `top:${top}px`;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", ink ? "0 0 229 47" : "0 0 190 47");
  svg.setAttribute("style", at(ink ? 246 : 90));
  svg.innerHTML = `<path d="${ink ? "M12 34C40 14 62 10 84 14S130 36 156 34S194 24 216 11" : "M10 33C29 14 48 9 66 10S108 34 142 34S174 28 190 24"}" fill="none"/>`;
  const [min, max] = ink ? [1, 20] : [8, 24];
  const range = h("input", {
    type: "range", min, max, value: style[name].size, step: "any", "aria-label": t("Grosor", "Thickness"), style: at(ink ? 342.5 : 190.5),
    oninput: e => { style[name].size = +e.target.value; preview(); applyStyle(); },
  });
  const preview = () => {
    svg.firstChild.style.stroke = style[name].color;
    svg.firstChild.style.strokeWidth = style[name].size;
    range.style.setProperty("--p", (style[name].size - min) / (max - min));
  };
  preview();
  const grid = swatches(name, ink ? EDGE_INK : EDGE_HIGHLIGHT, ink ? 6 : 5, preview);
  grid.style.top = "46px";
  const el = popup(anchor, `palette ${name}`, "left",
    h("h3", { style: at(16) }, t("Colores", "Colors")), grid, svg,
    h("h3", { style: at(ink ? 310.5 : 154.5) }, t("Grosor", "Thickness"),
      ink ? null : h("span", { class: "hint", title: t("El grosor no se aplica al resaltar texto", "Thickness does not apply when highlighting text") }, icon("info_16"))),
    range,
    h("div", { class: "ends", style: at(ink ? 356.5 : 204.5) }, h("span", {}, t("Fino", "Thin")), h("span", {}, t("Grueso", "Thick"))));
  if (!ink) {
    el.append(h("hr", { style: at(236) }),
      h("label", { class: "switch", style: at(257) }, t("Solo texto resaltado", "Text only highlight"),
        h("input", { type: "checkbox", role: "switch", checked: textOnly, onchange: e => { textOnly = e.target.checked; setTool("highlight"); } })));
  }
}

/** Chrome: panel derecho de tinta o texto. */
function renderPanel() {
  const panel = $("panel");
  panel.hidden = !tool;
  if (!tool) return;
  if (tool === "text") {
    const sizes = [6, 8, 10, 12, 14, 18, 24, 32, 40, 48, 64, 72, 100];
    const later = (iconName, es, en, on) => {
      const b = btn("", iconName, t(es, en), on ? null : pending(t(es, en)));
      b.classList.toggle("on", !!on);
      return b;
    };
    panel.replaceChildren(h("div", { class: "text-panel" },
      h("h3", {}, t("Fuente", "Font")),
      h("select", { "aria-label": t("Fuente", "Font") }, h("option", {}, "Sans Serif")),
      h("select", { "aria-label": t("Tamaño de fuente", "Font size"), onchange: e => { style.text.size = +e.target.value; applyStyle(); } },
        ...sizes.map(s => h("option", { value: s, selected: s === style.text.size }, String(s)))),
      h("h3", { style: "margin-top:32px" }, t("Estilos", "Styles")),
      h("div", { class: "styles" },
        later("format_bold", "Negrita", "Bold"), later("format_italic", "Cursiva", "Italic"),
        later("format_underlined", "Subrayado", "Underline"), later("format_strikethrough", "Tachado", "Strikethrough")),
      h("div", { class: "styles" },
        later("format_align_left", "Izquierda", "Left", true), later("format_align_center", "Centrar", "Center"),
        later("format_align_right", "Derecha", "Right")),
      h("h3", { style: "margin:32px 0 12px" }, t("Color del texto", "Text color")),
      swatches("text", CHROME_TEXT, 5)));
    return;
  }
  const tab = (name, iconName, label) => {
    const on = tool === name;
    const b = btn(`tool-${name}`, iconName + (on ? "_fill" : ""), label, () => setTool(name));
    b.classList.toggle("on", on);
    return b;
  };
  const tools = h("div", { class: "tools" },
    tab("ink", "ink_pen", t("Bolígrafo", "Pen")),
    tab("highlight", "ink_highlighter", t("Subrayador", "Highlighter")),
    tab("eraser", "ink_eraser", t("Goma de borrar", "Eraser")));
  if (tool === "eraser") {
    panel.replaceChildren(tools);
    return;
  }
  const name = tool;
  const widths = name === "ink" ? [1, 2, 3, 6, 8] : [8, 10, 12, 16, 24];
  const labels = [t("Extrafino", "Extra thin"), t("Fino", "Thin"), t("Media", "Medium"), t("Grueso", "Thick"), t("Extragrueso", "Extra thick")];
  const sizes = h("div", { class: "sizes" });
  widths.forEach((w, i) => {
    const b = btn("", `${name === "ink" ? "pen" : "hl"}_size_${i + 1}`, labels[i], () => { style[name].size = w; applyStyle(); renderPanel(); });
    b.classList.toggle("on", style[name].size === w);
    sizes.append(b);
  });
  panel.replaceChildren(tools,
    h("h3", {}, t("Tamaño", "Size")), sizes,
    h("h3", { style: "margin-top:32px" }, "Color"), swatches(name, name === "ink" ? CHROME_INK : CHROME_HIGHLIGHT, 5));
}

const editing = name => eventBus.dispatch("editingaction", { source: window, name });
eventBus.on("editingstateschanged", ({ details }) => {
  if ($("undo") && "hasSomethingToUndo" in details) $("undo").disabled = !details.hasSomethingToUndo;
  if ($("redo") && "hasSomethingToRedo" in details) $("redo").disabled = !details.hasSomethingToRedo;
});

// ---------- Guardar e imprimir ----------

async function pdfBlob() {
  uiManager?.commitOrRemove();
  const data = pdf.annotationStorage.size > 0 ? await pdf.saveDocument() : await pdf.getData();
  return new Blob([data], { type: "application/pdf" });
}

function setDirty(value) {
  dirty = value;
  if ($("save")) $("save").disabled = !value;
}

async function save(askWhere) {
  if (!pdf) return;
  try {
    // El selector va primero: necesita el clic reciente del usuario.
    if (askWhere || !saveHandle) {
      saveHandle = await showSaveFilePicker({
        suggestedName: fileName,
        types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }],
      });
    }
    const blob = await pdfBlob();
    const out = await saveHandle.createWritable();
    await out.write(blob);
    await out.close();
    pdf.annotationStorage.resetModified();
    setDirty(false);
    toast(t("Guardado", "Saved"));
  } catch (err) {
    if (err.name === "AbortError") return;
    console.error(err);
    toast(t("No se pudo guardar: ", "Could not save: ") + err.message);
  }
}

let printing = false;
async function print() {
  if (!pdf || printing) return;
  printing = true;
  const box = $("print");
  const urls = [];
  const pageStyle = h("style");
  try {
    uiManager?.commitOrRemove();
    toast(t("Preparando la impresión…", "Preparing to print…"));
    const storage = pdf.annotationStorage.print;
    const DPI = 150;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const size = page.getViewport({ scale: 1 });
      if (n === 1) pageStyle.textContent = `@page { size: ${size.width}pt ${size.height}pt; margin: 0; }`;
      const viewport = page.getViewport({ scale: DPI / 72 });
      const canvas = h("canvas", { width: Math.floor(viewport.width), height: Math.floor(viewport.height) });
      await page.render({
        canvas, viewport, intent: "print",
        annotationMode: AnnotationMode.ENABLE_STORAGE, printAnnotationStorage: storage,
      }).promise;
      const url = URL.createObjectURL(await new Promise(done => canvas.toBlob(done)));
      canvas.width = canvas.height = 0;
      urls.push(url);
      const img = h("img", { src: url });
      // Un pelo menos que la hoja, para que el redondeo no genere páginas en blanco.
      box.append(h("div", { style: `width:${size.width}pt;height:${size.height - 0.5}pt` }, img));
      await img.decode();
    }
    document.head.append(pageStyle);
    $("toast").classList.remove("show");
    window.print();
  } catch (err) {
    console.error(err);
    toast(t("No se pudo imprimir: ", "Could not print: ") + err.message);
  } finally {
    box.replaceChildren();
    pageStyle.remove();
    urls.forEach(URL.revokeObjectURL);
    printing = false;
  }
}

// ---------- Propiedades ----------

async function showProperties() {
  if (!pdf) return;
  const [{ info }, { length }, page] = await Promise.all([pdf.getMetadata(), pdf.getDownloadInfo(), pdf.getPage(1)]);
  const lang = navigator.language;
  const number = (n, digits) => n.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const date = v => {
    const d = pdfjsLib.PDFDateString.toDateObject(v);
    // Edge en inglés usa la fecha larga; el resto, la corta.
    return d && (edge && !spanish ? d.toLocaleString(lang) : d.toLocaleString(lang, { dateStyle: "short", timeStyle: "medium" }));
  };
  const size = length < 1 << 20 ? `${number(length / 1024, 1)} KB` : `${number(length / (1 << 20), 1)} MB`;
  const { width, height } = page.getViewport({ scale: 1 });
  const shape = width > height ? t("horizontal", "landscape") : t("vertical", "portrait");
  const pageSize = lang === "en-US"
    ? `${number(width / 72, 2)} × ${number(height / 72, 2)} in (${shape})`
    : `${Math.round(width / 72 * 25.4)} × ${Math.round(height / 72 * 25.4)} mm (${shape})`;
  const web = info.IsLinearized ? t("Sí", "Yes") : "No";
  const close = () => d.close();
  let d;

  if (edge) {
    const row = ([k, v]) => h("div", { class: "prop" }, h("span", {}, `${k}:`),
      v ? h("span", { title: String(v) }, String(v)) : h("span", { class: "none" }, t("No disponible", "Not available")));
    const path = rawFile ? decodeURI(rawFile.replace(/^file:\/+/i, "")) : "";
    d = h("dialog", { class: "props" },
      h("h1", {}, t("Propiedades de documento", "Document properties")),
      btn("propsX", "dismiss", t("Cerrar", "Close"), close),
      h("h2", {}, t("Descripción", "Description")),
      ...[[t("Nombre de archivo", "File name"), fileName], [t("Tamaño de archivo", "File size"), size],
        [t("Título", "Title"), info.Title], [t("Autor", "Author"), info.Author], [t("Asunto", "Subject"), info.Subject],
        [t("Palabras clave", "Keywords"), info.Keywords], [t("Fecha de creación", "Created on"), date(info.CreationDate)],
        [t("Modificado el", "Modified on"), date(info.ModDate)], [t("Creador", "Creator"), info.Creator]].map(row),
      h("hr"),
      h("h2", {}, t("Avanzado", "Advanced")),
      ...[[t("Productor de PDF", "PDF producer"), info.Producer], [t("Versión de PDF", "PDF version"), info.PDFFormatVersion],
        [t("Ubicación", "Location"), path], [t("Número de páginas", "Page count"), pdf.numPages],
        [t("Tamaño de página", "Page size"), pageSize], [t("Vista web rápida", "Fast web view"), web]].map(row),
      h("button", { class: "primary", onclick: close }, t("Cerrar", "Close")));
  } else {
    const groups = [
      [[t("Nombre", "File name"), fileName], [t("Tamaño de archivo", "File size"), size]],
      [[t("Título", "Title"), info.Title], [t("Autor", "Author"), info.Author], [t("Asunto", "Subject"), info.Subject],
        [t("Palabras clave", "Keywords"), info.Keywords], [t("Creado", "Created"), date(info.CreationDate)],
        [t("Modificado", "Modified"), date(info.ModDate)], [t("Aplicación", "Application"), info.Creator]],
      [[t("Proveedor de PDF", "PDF producer"), info.Producer], [t("Versión de PDF", "PDF version"), info.PDFFormatVersion],
        [t("Número de páginas", "Page count"), pdf.numPages], [t("Tamaño de página", "Page size"), pageSize]],
      [[t("Vista web rápida", "Fast web view"), web]],
    ];
    d = h("dialog", { class: "props" },
      h("h2", {}, t("Propiedades del documento", "Document properties")),
      h("table", {}, ...groups.map(rows => h("tbody", {}, ...rows.map(([k, v]) =>
        h("tr", {}, h("td", {}, `${k}:`), h("td", {}, String(v || "-"))))))),
      h("button", { class: "primary", onclick: close }, t("Cerrar", "Close")));
  }
  d.addEventListener("close", () => d.remove());
  d.tabIndex = -1;
  document.body.append(d);
  d.showModal();
  d.focus();
}

// ---------- Barra ----------

// Huecos reservados: aquí se conectará el LLM local.
const pending = what => () => toast(`${what}: ${t("todavía no está conectado.", "not connected yet.")}`);

function pageField() {
  return h("input", {
    id: "pageInput", value: "1", inputMode: "numeric", "aria-label": t("Número de página", "Page number"),
    onfocus: e => e.target.select(),
    onchange: e => {
      const n = parseInt(e.target.value, 10);
      if (n >= 1 && n <= viewer.pagesCount) viewer.currentPageNumber = n;
      e.target.value = viewer.currentPageNumber;
    },
  });
}

function chromeToolbar() {
  const zoomField = h("input", {
    id: "zoomInput", value: "100%", "aria-label": "Zoom",
    onfocus: e => e.target.select(),
    onchange: e => {
      const n = parseInt(e.target.value, 10);
      if (n) viewer.currentScale = Math.min(5, Math.max(0.25, n / 100));
      showZoom();
    },
  });
  const more = btn("more", "more_vert", t("Más acciones", "More actions"), e =>
    popup(e.currentTarget, "", "right",
      menuItem(t("Vista de dos páginas", "Two page view"), toggleTwoPages, { checked: viewer.spreadMode === 1 }),
      menuItem(t("Anotaciones", "Annotations"), toggleAnnotations, { checked: !annotationsHidden }),
      h("hr"),
      menuItem(t("Presentar", "Present"), present),
      menuItem(t("Propiedades del documento", "Document properties"), showProperties)));
  $("toolbar").append(
    h("div", { class: "group start" },
      btn("menu", "menu", t("Mostrar u ocultar barra lateral", "Toggle sidebar"), toggleSidebar), h("span", { id: "title" })),
    h("div", { class: "group center" },
      pageField(), h("span", { id: "pageCount" }), sep(),
      btn("zoomOut", "remove", t("Reducir", "Zoom out"), () => zoom(-1)), zoomField,
      btn("zoomIn", "add", t("Acercar", "Zoom in"), () => zoom(1)), sep("optional"),
      btn("fit", "fit_page_height", t("Ajustar a página", "Fit to page"), toggleFit, { class: "btn optional" }),
      btn("rotate", "rotate_90_degrees_ccw", t("Girar hacia la izquierda", "Rotate counterclockwise"), rotate, { class: "btn optional" }), sep("optional"),
      btn("text", "text_fields", t("Añadir anotaciones de texto", "Add text annotations"), () => toggleTool("text"), { class: "btn optional" }),
      btn("ink", "gesture", t("Dibujar", "Draw"), () => setTool(tool && tool !== "text" ? null : "ink"), { class: "btn optional" }), sep("optional"),
      btn("undo", "undo", t("Deshacer", "Undo"), () => editing("undo"), { class: "btn optional", disabled: true }),
      btn("redo", "redo", t("Rehacer", "Redo"), () => editing("redo"), { class: "btn optional", disabled: true })),
    h("div", { class: "group end" },
      h("button", { id: "ask", class: "btn text", title: t("Preguntar a una IA local sobre este PDF", "Ask a local AI about this PDF"), onclick: toggleChat }, t("Chat con IA", "AI chat")),
      btn("drive", "add_to_drive", t("Guardar en Google Drive", "Save to Google Drive"), pending("Drive"), { class: "btn optional" }),
      btn("download", "download", t("Descargar", "Download"), () => save(true)),
      btn("printBtn", "print", t("Imprimir", "Print"), print), more));
}

function edgeToolbar() {
  const tinted = (name, iconName, el) => {
    const fill = icon(`${iconName}_filled`);
    fill.classList.add("tint");
    el.firstChild.append(fill);
    return el;
  };
  // El relleno de color va detrás del contorno: el icono se compone de dos capas.
  const toolBtn = (name, iconName, title, cls) => {
    const el = h("button", { id: name, class: `btn ${cls}`, title, "aria-label": title, onclick: () => toggleTool(name) },
      h("span", { class: "layers" }, icon(iconName)));
    return tinted(name, iconName, el);
  };
  const split = (main, id, title) => h("div", { class: "split optional" }, main,
    btn(id, "chevron_12", title, e => edgePalette(main.id, e.currentTarget), { class: "btn chev" }));
  const highlight = toolBtn("highlight", "highlight", t("Resaltar", "Highlight"), "narrow");
  const draw = toolBtn("ink", "inking_tool", t("Dibujar", "Draw"), "text");
  draw.append(h("span", { class: "label" }, t("Dibujar", "Draw")));
  const ask = h("button", {
    id: "ask", class: "btn text", title: t("Preguntar a una IA local sobre este PDF", "Ask a local AI about this PDF"), onclick: toggleChat,
  }, h("span", { class: "label" }, t("Chat con IA", "AI chat")));

  const pageView = e => {
    const choice = (mode, iconName, label) => h("button", {
      class: viewer.spreadMode === mode ? "on" : "",
      onclick: ev => { ev.currentTarget.closest(".menu").hidePopover(); viewer.spreadMode = mode; },
    }, h("span", { class: "frame" }, icon(iconName)), label);
    popup(e.currentTarget, "layouts", "right",
      h("h3", {}, t("Vista de página", "Page view")),
      h("div", {}, choice(0, "document", t("Una página", "Single page")), choice(1, "two_page", t("Dos páginas", "Two page"))));
  };
  const settings = btn("settings", "settings", t("Configuración y más", "Settings and more"), e =>
    popup(e.currentTarget, "native", "edge",
      menuItem(t("Anclar la barra de herramientas", "Pin toolbar"), () => document.documentElement.classList.toggle("unpinned"),
        { checked: !document.documentElement.classList.contains("unpinned") }),
      menuItem(annotationsHidden ? t("Mostrar todas las anotaciones", "Show all annotations") : t("Ocultar todas las anotaciones", "Hide all annotations"), toggleAnnotations),
      h("hr"),
      menuItem(t("Ver propiedades del documento", "View document properties"), showProperties, { iconName: "info" })));
  const opt = { class: "btn optional" };
  $("toolbar").append(
    h("div", { class: "group start" },
      btn("menu", "toc", t("Contenido", "Contents"), toggleSidebar), sep(),
      split(highlight, "hlOpts", t("Seleccionar un color de resaltado", "Select a highlight color")),
      split(draw, "inkOpts", t("Seleccionar las propiedades de la entrada de lápiz", "Select ink properties")),
      btn("eraser", "eraser", t("Borrar", "Erase"), () => toggleTool("eraser"), opt), sep("optional"),
      btn("text", "text_field", t("Agregar texto", "Add text"), () => toggleTool("text"), opt), sep("optional"),
      btn("translate", "translate", t("Traducir", "Translate"), pending(t("Traducir", "Translate")), opt), sep("optional"),
      ask),
    h("div", { class: "group center" },
      btn("zoomOut", "subtract", t("Alejar (CTRL+signo menos)", "Zoom out (Ctrl+Minus key)"), () => zoom(-1)),
      btn("zoomIn", "add", t("Acercar (CTRL+signo más)", "Zoom in (Ctrl+Plus key)"), () => zoom(1)),
      btn("fit", "fit_width", t("Ajustar al ancho", "Fit to width"), toggleFit), sep(),
      pageField(), h("span", { id: "pageCount" }), sep("optional"),
      btn("rotate", "arrow_rotate_clockwise", t("Girar", "Rotate"), rotate, opt), sep("optional"),
      btn("pageView", "page_view", t("Vista de página", "Page view"), pageView, opt)),
    h("div", { class: "group end" },
      btn("search", "search", t("Buscar (Ctrl + F)", "Find (Ctrl + F)"), openFind), sep(),
      btn("printBtn", "print", t("Imprimir (Ctrl+P)", "Print (Ctrl+P)"), print),
      btn("save", "save", t("Guardar (Ctrl+S)", "Save (Ctrl+S)"), () => save(false), { disabled: true }),
      btn("saveAs", "save_edit", t("Guardar como", "Save as"), () => save(true)), sep(),
      btn("full", "arrow_maximize", t("Pantalla completa", "Enter PDF full screen"), present), settings));

  // La insignia del original, que se atenúa a los pocos segundos.
  const badge = h("div", { id: "badge" }, h("span", {}, t("Con tecnología de", "Powered by"), h("br"), "Adobe Acrobat"), h("img", { src: "icons/e-badge.svg", alt: "" }));
  document.body.append(badge);
  setTimeout(() => badge.classList.add("dim"), 8000);
}

function showZoom() {
  if ($("zoomInput")) $("zoomInput").value = `${Math.round(viewer.currentScale * 100)}%`;
}
eventBus.on("scalechanging", showZoom);
eventBus.on("pagechanging", ({ pageNumber }) => {
  $("pageInput").value = pageNumber;
  markThumb(pageNumber);
});

// ---------- Panel lateral ----------

let sideTab = "thumbs";
let outline = null;

function toggleSidebar() {
  $("sidebar").hidden = !$("sidebar").hidden;
  $("menu").classList.toggle("shown", edge && !$("sidebar").hidden);
  if (!$("sidebar").hidden) markThumb(viewer.currentPageNumber);
}

async function buildSidebar() {
  outline = await pdf.getOutline();
  sideTab = edge && outline?.length ? "outline" : "thumbs";
  const thumbs = h("div", { id: "thumbs" });
  const first = await pdf.getPage(1);
  const observer = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      observer.unobserve(e.target);
      drawThumb(e.target);
    }
  }, { rootMargin: "400px" });
  const base = first.getViewport({ scale: 1 });
  const width = edge ? 180 : 108;
  for (let n = 1; n <= pdf.numPages; n++) {
    const canvas = h("canvas", { style: `width:${width}px;height:${(width * base.height) / base.width}px` });
    const item = h("button", {
      class: "thumb", "aria-label": `${t("Página", "Page")} ${n}`,
      onclick: () => (viewer.currentPageNumber = n),
    }, h("div", { class: "frame" }, canvas), h("span", {}, String(n)));
    item.dataset.page = n;
    thumbs.append(item);
    observer.observe(item);
  }
  const outlineEl = h("div", { id: "outline" }, outlineList(outline ?? []));
  const parts = [];
  if (edge) {
    parts.push(h("div", { class: "side-head" }, h("h1", {}, t("Tabla de contenido", "Table of Contents")),
      btn("closeSide", "dismiss", t("Cerrar", "Close"), toggleSidebar)));
  }
  const tabs = h("div", { class: "tabs" });
  if (outline?.length) {
    const tab = (name, iconName, label) => {
      const b = btn("", iconName, label, () => { sideTab = name; showTab(); });
      b.dataset.tab = name;
      return h("div", { class: "tab" }, b);
    };
    tabs.append(
      tab("thumbs", "image", edge ? t("Vista en miniatura", "Thumbnail view") : t("Miniaturas", "Thumbnails")),
      tab("outline", edge ? "text_bullet_list" : "list_alt", edge ? t("Vista de lista", "List view") : t("Esquema del documento", "Document outline")));
  }
  const showTab = () => {
    thumbs.hidden = sideTab !== "thumbs";
    outlineEl.hidden = sideTab !== "outline";
    for (const el of tabs.children) el.classList.toggle("on", el.firstChild.dataset.tab === sideTab);
  };
  $("sidebar").classList.toggle("has-outline", !!outline?.length);
  $("sidebar").replaceChildren(...parts, h("div", { class: "side-row" }, outline?.length ? tabs : "", h("div", { class: "side-body" }, thumbs, outlineEl)));
  showTab();
  markThumb(1);
}

async function drawThumb(item) {
  const page = await pdf.getPage(+item.dataset.page);
  const canvas = item.querySelector("canvas");
  const cssWidth = parseFloat(canvas.style.width);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: (cssWidth * devicePixelRatio) / base.width });
  canvas.style.height = `${(cssWidth * base.height) / base.width}px`;
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvas, viewport }).promise;
}

function outlineList(items, depth = 0) {
  return h("ul", {}, ...items.map(item => {
    const children = item.items?.length ? outlineList(item.items, depth + 1) : null;
    if (children) children.hidden = true;
    const toggle = children
      ? btn("", edge ? "triangle" : "chevron_right", t("Sección", "Section"), e => {
        e.stopPropagation();
        children.hidden = !children.hidden;
        e.currentTarget.classList.toggle("expanded", !children.hidden);
      }, { class: "btn twist" })
      : h("span", { class: "twist" });
    const go = () => {
      if (item.dest) linkService.goToDestination(item.dest);
      else if (item.url) window.open(item.url, "_blank", "noopener");
    };
    return h("li", {}, h("div", { class: "row", tabIndex: 0, role: "link", style: `--depth:${depth}`, onclick: go, onkeydown: e => e.key === "Enter" && e.target === e.currentTarget && go() },
      toggle, h("span", { class: "text" }, item.title)), children);
  }));
}

function markThumb(n) {
  const thumbs = $("thumbs");
  if (!thumbs) return;
  thumbs.querySelector(".on")?.classList.remove("on");
  const item = thumbs.children[n - 1];
  item?.classList.add("on");
  if (!$("sidebar").hidden && !thumbs.hidden) item?.scrollIntoView({ block: "nearest" });
}

// ---------- Chat con IA ----------

const chat = createChat({
  t, getPdf: () => pdf, getPage: () => viewer.currentPageNumber, onChange: drawChat, model: localStorage.chatModel ?? "",
});

function buildChat() {
  const input = h("textarea", {
    id: "chatInput", rows: 3, placeholder: t("Pregunta sobre este PDF…", "Ask about this PDF…"),
    onkeydown: e => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      sendChat();
    },
  });
  $("chat").append(
    h("header", {}, h("h2", {}, t("Chat con IA", "AI chat")),
      h("select", { id: "chatModel", title: t("Modelo", "Model"), onchange: e => {
        localStorage.chatModel = e.target.value;
        chat.setModel(e.target.value);
      } }),
      h("button", { class: "link", onclick: () => chat.clear() }, t("Borrar", "Clear")),
      h("button", { class: "link", onclick: toggleChat }, t("Cerrar", "Close"))),
    h("div", { id: "chatLog", role: "log" }),
    h("footer", {}, input, h("button", { id: "chatSend", onclick: () => (chat.busy ? chat.stop() : sendChat()) })),
    h("p", { class: "note" }, t("Funciona en tu ordenador con Ollama. Puede equivocarse.", "Runs on your computer with Ollama. It can make mistakes.")));
}
function sendChat() {
  const text = $("chatInput").value.trim();
  if (!text || !pdf || chat.busy) return;
  $("chatInput").value = "";
  chat.ask(text);
}
function drawChat() {
  const log = $("chatLog");
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.replaceChildren(...chat.turns.flatMap(({ question, answer, error, done, model }) => [
    h("div", { class: "msg mine" }, question),
    h("div", { class: "msg" }, answer || (done ? null : t("Leyendo y pensando…", "Reading and thinking…")),
      error ? h("p", { class: "error" }, error) : null, model ? h("small", {}, model) : null),
  ]));
  if (atEnd || !chat.turns.at(-1)?.answer) log.scrollTop = log.scrollHeight;
  $("chatSend").textContent = chat.busy ? t("Detener", "Stop") : t("Enviar", "Send");
}
async function toggleChat() {
  const open = $("chat").hidden;
  $("chat").hidden = !open;
  $("ask").classList.toggle("open", open);
  if (!open) return;
  if (!$("chatLog")) buildChat();
  drawChat();
  $("chatInput").focus();
  const names = await chat.models().catch(() => []);
  const chosen = names.includes(chat.model) ? chat.model : names.includes(MODEL) ? MODEL : names[0];
  if (chosen && chosen !== chat.model) chat.setModel(chosen);
  $("chatModel").hidden = !names.length;
  $("chatModel").replaceChildren(...names.map(n => h("option", { value: n, selected: n === chosen }, n)));
}

// ---------- Buscar ----------

function find(type = "", findPrevious = false) {
  eventBus.dispatch("find", {
    source: window, type, query: $("findInput").value, findPrevious,
    caseSensitive: false, entireWord: false, highlightAll: false, matchDiacritics: false,
  });
}

function openFind() {
  $("findbar").hidden = false;
  $("findInput").select();
  $("findInput").focus();
  if ($("findInput").value) find();
}
function closeFind() {
  $("findbar").hidden = true;
  $("ticks").replaceChildren();
  eventBus.dispatch("findbarclose", { source: window });
  container.focus();
}
function buildFindbar() {
  const bar = $("findbar");
  // El sitio de la barra original depende de los botones de cada navegador: Alt + arrastrar la coloca y se recuerda.
  const place = right => bar.style.setProperty("--right", `${right}px`);
  const saved = Number(localStorage.findRight);
  if (saved > 0) place(saved);
  bar.addEventListener("pointerdown", e => {
    if (!e.altKey) return;
    e.preventDefault();
    const right = innerWidth - bar.getBoundingClientRect().right + e.clientX;
    bar.setPointerCapture(e.pointerId);
    bar.onpointermove = m => {
      localStorage.findRight = Math.max(1, Math.min(innerWidth - bar.offsetWidth, Math.round(right - m.clientX)));
      place(localStorage.findRight);
    };
    bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = null; };
  });
  bar.append(
    h("input", {
      id: "findInput", "aria-label": t("Buscar", "Find"), oninput: () => find(),
      onkeydown: e => {
        if (e.key === "Enter") find("again", e.shiftKey);
        if (e.key === "Escape") closeFind();
      },
    }),
    h("span", { id: "findCount" }), sep(),
    btn("findPrev", edge ? "chevron_up" : "expand_less", t("Anterior", "Previous"), () => find("again", true)),
    btn("findNext", edge ? "chevron_down" : "expand_more", t("Siguiente", "Next"), () => find("again")),
    btn("findClose", edge ? "dismiss" : "close", t("Cerrar", "Close"), closeFind));
  $("findPrev").disabled = $("findNext").disabled = true;
}
const showCount = ({ matchesCount: { current, total } }) => {
  const query = $("findInput").value;
  $("findCount").textContent = query ? `${current}/${total}` : "";
  $("findPrev").disabled = $("findNext").disabled = !query || !total;
};
/** Marcas junto a la barra de desplazamiento, a la altura de cada resultado. */
let tickRun = 0;
async function drawTicks() {
  const run = ++tickRun;
  await new Promise(done => setTimeout(done, 150));
  const ticks = [];
  const doc = pdf;
  for (const [i, matches] of findController.pageMatches.entries()) {
    if (run !== tickRun || doc !== pdf || ticks.length > 500) break;
    if (!matches?.length) continue;
    const page = await doc.getPage(i + 1);
    const { items } = await page.getTextContent();
    const { div, viewport } = viewer.getPageView(i);
    let item = 0;
    let end = 0;
    for (const at of matches) {
      while (item < items.length && end <= at) end += items[item].str.length + (items[item++].hasEOL ? 1 : 0);
      const { transform } = items[Math.max(0, item - 1)];
      const [, y] = viewport.convertToViewportPoint(transform[4], transform[5]);
      ticks.push(h("i", { style: `top:${(div.offsetTop + y) / container.scrollHeight * 100}%` }));
    }
  }
  if (run === tickRun && !$("findbar").hidden) $("ticks").replaceChildren(...ticks);
}
eventBus.on("updatefindmatchescount", drawTicks);
eventBus.on("updatefindmatchescount", showCount);
eventBus.on("updatefindcontrolstate", showCount);

// ---------- Teclado y rueda ----------

addEventListener("keydown", e => {
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === "Escape" && tool && !e.target.closest(".annotationEditorLayer, .menu, dialog")) return setTool(null);
  if (!mod || e.altKey) return;
  const action = {
    f: openFind, p: print, s: () => save(e.shiftKey || !edge),
    "+": () => zoom(1), "=": () => zoom(1), "-": () => zoom(-1), 0: () => (viewer.currentScale = 1),
  }[e.key.toLowerCase()];
  if (!action) return;
  e.preventDefault();
  e.stopPropagation();
  action();
}, true);

let wheel = 0;
container.addEventListener("wheel", e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  wheel += e.deltaY;
  if (Math.abs(wheel) < 50) return;
  zoom(-wheel);
  wheel = 0;
}, { passive: false });

addEventListener("beforeunload", e => dirty && e.preventDefault());

// ---------- Abrir ----------

/** `fetch` no admite file://, pero XMLHttpRequest sí (con el permiso de archivos). */
function readLocal(url) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    xhr.onload = () => (xhr.response?.byteLength ? resolve(xhr.response) : reject(new Error(t("archivo vacío", "empty file"))));
    xhr.onerror = () => reject(new Error(t("no se pudo leer el archivo", "could not read the file")));
    xhr.send();
  });
}

function askPassword(setPassword, reason) {
  const input = h("input", { type: "password", "aria-label": t("Contraseña", "Password") });
  const d = dialog(t("Este documento está protegido", "This document is password protected"),
    h("form", { onsubmit: e => { e.preventDefault(); d.close(); setPassword(input.value); } },
      h("p", {}, reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
        ? t("Contraseña incorrecta. Prueba otra vez.", "Wrong password. Try again.")
        : t("Escribe la contraseña para abrirlo.", "Enter the password to open it.")),
      input,
      h("footer", {}, h("button", { class: "primary" }, t("Abrir", "Open")))));
  d.addEventListener("cancel", e => e.preventDefault());
  input.focus();
}

async function open(data, name) {
  if (pdf) {
    if (dirty && !confirm(t("Hay cambios sin guardar. ¿Descartarlos?", "Discard unsaved changes?"))) return;
    setTool(null);
    viewer.setDocument(null);
    linkService.setDocument(null);
    await pdf.loadingTask.destroy();
    pdf = null;
  }
  const task = pdfjsLib.getDocument({
    data,
    cMapUrl: VENDOR + "cmaps/", cMapPacked: true,
    standardFontDataUrl: VENDOR + "standard_fonts/", wasmUrl: VENDOR + "wasm/", iccUrl: VENDOR + "iccs/",
  });
  task.onPassword = askPassword;
  const doc = await task.promise;
  const getPage = doc.getPage.bind(doc);
  const hooked = new WeakSet();
  doc.getPage = async n => {
    const page = await getPage(n);
    if (!hooked.has(page)) {
      hooked.add(page);
      hookRender(page);
    }
    return page;
  };
  pdf = doc;
  fileName = name;
  saveHandle = null;
  setDirty(false);
  pdf.annotationStorage.onSetModified = () => setDirty(true);
  const { info } = await pdf.getMetadata();
  // Como los originales: Chrome muestra el título del PDF y Edge el nombre del archivo.
  document.title = (!edge && info.Title) || fileName;
  if ($("title")) $("title").textContent = document.title;
  $("pageCount").replaceChildren(...(edge ? [`${t("de", "of")} ${pdf.numPages}`] : [h("span", {}, "/"), h("span", {}, String(pdf.numPages))]));
  $("pageInput").value = 1;
  $("welcome").hidden = true;
  await buildSidebar();
  $("sidebar").hidden = edge || innerWidth < 900;
  viewer.setDocument(pdf);
  linkService.setDocument(pdf);
}

eventBus.on("pagesinit", () => {
  viewer.currentScaleValue = "page-width";
  if (viewer.currentScale > 1) viewer.currentScale = 1;
  fitted = null;
  requestAnimationFrame(() => { if (viewer.currentPageNumber === 1) container.scrollTop = 0; });
  const page = new URLSearchParams(location.hash.slice(1)).get("page");
  if (page) viewer.currentPageNumber = Math.min(Math.max(1, parseInt(page, 10) || 1), viewer.pagesCount);
});

async function openFile(file) {
  try {
    await open(await file.arrayBuffer(), file.name);
  } catch (err) {
    showWelcome(err);
  }
}

async function showWelcome(err) {
  const allowed = await chrome.extension.isAllowedFileSchemeAccess();
  const picker = h("input", { type: "file", accept: "application/pdf,.pdf", hidden: true, onchange: () => picker.files[0] && openFile(picker.files[0]) });
  const page = `${edge ? "edge" : "chrome"}://extensions/?id=${chrome.runtime.id}`;
  $("welcome").replaceChildren(
    h("h1", {}, err ? t("No se pudo abrir el PDF", "Could not open the PDF") : t("Visor PDF local", "Local PDF viewer")),
    err ? h("p", {}, err.message) : "",
    allowed ? "" : h("p", {}, t(
      "Falta un permiso: activa «Permitir acceso a las URL de archivo» en la página de la extensión. Así tus PDF se abrirán aquí solos.",
      "One permission is missing: turn on “Allow access to file URLs” on the extension page, and your PDFs will open here automatically.")),
    allowed ? "" : h("button", { class: "primary", onclick: () => chrome.tabs.create({ url: page }) }, t("Abrir la página de la extensión", "Open the extension page")),
    h("p", {}, t("También puedes arrastrar un PDF hasta aquí.", "You can also drop a PDF here.")),
    h("button", { class: "primary", onclick: () => picker.click() }, t("Elegir un PDF", "Choose a PDF")), picker);
  $("welcome").hidden = false;
}

addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => {
  e.preventDefault();
  if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
});

(edge ? edgeToolbar : chromeToolbar)();
buildFindbar();

if (rawFile) {
  const url = rawFile.split("#")[0];
  try {
    // Solo archivos locales: nadie puede usar el visor para cargar otra cosa.
    if (!/^file:/i.test(url)) throw new Error(t("solo se admiten archivos locales", "only local files are supported"));
    let name = url.split("/").pop();
    try { name = decodeURIComponent(name); } catch { /* nombre con % suelto: se deja como está */ }
    await open(await readLocal(url), name);
  } catch (err) {
    console.error(err);
    showWelcome(err);
  }
} else {
  showWelcome();
}
