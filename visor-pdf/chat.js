// Chat con un modelo local (Ollama) sobre el PDF abierto. Aquí no hay interfaz: eso está en viewer.js.
const OLLAMA = "http://127.0.0.1:11434";
export const MODEL = "qwen3.5:4b"; // El que se propone si no hay ninguno instalado.

// Lo lento es que el modelo lea. Sin gráfica, un PDF corto se le pasa entero y de uno largo, solo lo relacionado.
// Con el modelo en la gráfica se le puede pasar mucho más. `whole` y `excerpts` van en caracteres.
const CPU = { whole: 6_000, excerpts: 2_800, num_ctx: 8_192 };
const GPU = { whole: 60_000, excerpts: 12_000, num_ctx: 32_768 };
const CHUNK = 560;
const MEMORY = 6; // preguntas anteriores que recuerda
const MAX_ANSWER = 1_500; // en tokens

const STOP = new Set(("que cual cuales como cuando cuanto cuanta cuantos cuantas donde quien para por con sin los las una uno unos unas del " +
  "sobre este esta esto estos estas ese esa eso hay son fue ser esta mas pero sus the what which how when where who and for with from this that are was").split(" "));
const BROAD = /\b(resum\w*|sintesis|de que (va|trata|habla)|puntos? (clave|principal\w*)|ideas? principal\w*|summar\w*|what is (this|it|the document|the pdf) about|main points?)\b/;
const HERE = /\b(esta pagina|this page)\b/;

/** Texto marcado con su página al principio y al final: así el modelo cita mejor de dónde sale. */
const mark = (page, text) => `<p. ${page}>\n${text.trim()}\n</p. ${page}>`;

const plain = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
/** Raíces aproximadas de las palabras con contenido («amortiza» y «amortización» coinciden). */
const terms = s => (plain(s).match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.slice(0, 5));

async function readPages(pdf) {
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    pages.push(items.map(i => i.str + (i.hasEOL ? "\n" : "")).join("").trim());
  }
  return pages;
}

function split(pages) {
  const chunks = [];
  pages.forEach((text, i) => {
    let current = "";
    for (const piece of text.match(/[^\n]{1,300}\n?|\n/g) ?? []) {
      if (current.length + piece.length > CHUNK) {
        chunks.push({ page: i + 1, text: current });
        current = "";
      }
      current += piece;
    }
    if (current.trim()) chunks.push({ page: i + 1, text: current });
  });
  for (const c of chunks) c.terms = terms(c.text);
  // Las páginas de índice nombran todos los temas sin explicar ninguno.
  const useful = chunks.filter(c => !/(\. ?){8}/.test(c.text));
  return useful.length ? useful : chunks;
}

/** Fragmentos más relacionados con la pregunta (BM25), en el orden del documento. */
function pick(chunks, question, previous, currentPage, limit) {
  const max = Math.floor(limit / CHUNK);
  const q = plain(question);
  if (BROAD.test(q) && !HERE.test(q)) {
    const step = Math.max(1, chunks.length / max);
    return Array.from({ length: Math.min(max, chunks.length) }, (_, i) => chunks[Math.floor(i * step)]);
  }
  const average = chunks.reduce((sum, c) => sum + c.terms.length, 0) / chunks.length || 1;
  const rank = weights => {
    const scores = new Map(chunks.map(c => [c, HERE.test(q) && c.page === currentPage ? 100 : 0]));
    for (const [word, weight] of weights) {
      const found = chunks.map(c => c.terms.filter(w => w === word).length);
      const df = found.filter(Boolean).length;
      const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5));
      chunks.forEach((c, i) => {
        const tf = found[i];
        scores.set(c, scores.get(c) + weight * idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * c.terms.length / average)));
      });
    }
    return chunks.filter(c => scores.get(c) > 0).sort((x, y) => scores.get(y) - scores.get(x));
  };
  const weigh = (text, context) => new Map([...terms(context).map(w => [w, 0.4]), ...terms(text).map(w => [w, 1])]);
  // Si la pregunta tiene apartados, a), b)…, se busca también para cada uno y se reparten los fragmentos.
  const parts = question.split(/^\s*[a-z]\)/m).slice(1);
  const lists = [rank(weigh(question, previous)), ...parts.map(p => rank(weigh(p, "")))];
  const best = new Set();
  for (let i = 0; best.size < max && lists.some(l => i < l.length); i++) {
    for (const list of lists) if (list[i] && best.size < max) best.add(list[i]);
  }
  // Si nada coincide, al menos el principio: suele decir qué es el documento.
  if (!best.size) return chunks.slice(0, max);
  return [...best].sort((a, b) => chunks.indexOf(a) - chunks.indexOf(b));
}

/** Quita los restos de Markdown: el panel muestra texto sin formato. */
const clean = s => s.replace(/\*\*|^#+ /gm, "").trim();

/**
 * Conversación sobre un PDF. `turns` son los mensajes: { question, answer, error, done }.
 * `onChange` avisa cada vez que hay algo nuevo que pintar.
 */
export function createChat({ t, getPdf, getPage, onChange = () => {}, model = "" }) {
  const turns = [];
  let abort = null;
  let source = null;
  let profile = CPU;

  const read = () => (source ??= readPages(getPdf()).then(pages => ({
    empty: pages.join("").replace(/\s/g, "").length < 20,
    text: pages.map((p, i) => mark(i + 1, p)).join("\n"),
    chunks: split(pages),
  })));

  const system = whole => t(
    "Ayudas a estudiar un PDF. Básate en lo que dice el documento; si no lo dice, dilo. Contesta en el idioma de la pregunta. Si es una duda, responde en pocas frases. Si es un ejercicio, resuelve todos los apartados con las cuentas paso a paso. Escribe texto sin formato, sin Markdown ni LaTeX. Termina con la página en la que te basas entre paréntesis, por ejemplo (p. 3).",
    "You help study a PDF. Rely on what the document says; if it does not say it, say so. Answer in the language of the question. For a quick question, answer in a few sentences. For an exercise, solve every part and show the working step by step. Write plain text, with no Markdown or LaTeX. End with the page you relied on in parentheses, for example (p. 3).",
  ) + (whole ? `\n\n${t("DOCUMENTO", "DOCUMENT")}:\n${whole}` : "");

  async function request(path, body, signal) {
    let response;
    try {
      response = await fetch(OLLAMA + path, body && { method: "POST", body: JSON.stringify(body), signal });
    } catch (e) {
      if (e.name === "AbortError") throw e;
      throw new Error(t("Ollama no está abierto. Ábrelo y vuelve a preguntar.", "Ollama is not running. Open it and ask again."));
    }
    if (!response.ok) throw new Error(`Ollama: ${(await response.json().catch(() => ({}))).error ?? response.status}`);
    return response;
  }

  async function models() {
    const { models: list = [] } = await (await request("/api/tags")).json();
    return list.map(m => m.name).filter(n => !/embed/.test(n));
  }

  async function chooseModel() {
    const names = await models();
    if (!names.includes(model)) model = names.includes(MODEL) ? MODEL : names[0];
    if (!model) throw new Error(t(`Falta el modelo. Instálalo con: ollama pull ${MODEL}`, `Model missing. Install it with: ollama pull ${MODEL}`));
  }

  /** Carga el modelo y mira si ha cabido en la gráfica, para decidir cuánto texto darle. */
  async function load(signal) {
    await (await request("/api/generate", { model, keep_alive: "15m", options: { num_ctx: profile.num_ctx } }, signal)).json();
    const { models: loaded = [] } = await (await request("/api/ps")).json();
    const info = loaded.find(m => m.name === model);
    if (info) profile = info.size_vram >= info.size * 0.95 ? GPU : CPU;
  }

  async function answer(turn, signal) {
    const doc = await read();
    if (doc.empty) throw new Error(t("Este PDF no tiene texto: parece escaneado.", "This PDF has no text: it looks scanned."));
    await chooseModel();
    await load(signal);
    turn.model = model;
    const history = turns.filter(x => x !== turn && x.done && !x.error).slice(-MEMORY);
    const whole = doc.text.length <= profile.whole;
    const excerpts = whole ? "" : pick(doc.chunks, turn.question, history.at(-1)?.question ?? "", getPage(), profile.excerpts)
      .map(c => mark(c.page, c.text)).join("\n");
    const response = await request("/api/chat", {
      model, think: false, keep_alive: "15m",
      options: { num_ctx: profile.num_ctx, num_predict: MAX_ANSWER, temperature: 0.2 },
      messages: [
        { role: "system", content: system(whole && doc.text) },
        ...history.flatMap(x => [{ role: "user", content: x.question }, { role: "assistant", content: x.answer }]),
        { role: "user", content: excerpts ? `${t("FRAGMENTOS DEL DOCUMENTO", "DOCUMENT EXCERPTS")}:\n${excerpts}\n\n${t("PREGUNTA", "QUESTION")}: ${turn.question}` : turn.question },
      ],
    }, signal);
    let raw = "";
    let rest = "";
    const take = line => {
      if (!line.trim()) return;
      const data = JSON.parse(line);
      if (data.error) throw new Error(`Ollama: ${data.error}`);
      raw += data.message?.content ?? "";
      if (data.done) turn.cut = data.done_reason === "length";
    };
    for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + text).split("\n");
      rest = lines.pop();
      lines.forEach(take);
      turn.answer = clean(raw);
      onChange();
    }
    take(rest);
    turn.answer = clean(raw);
    if (!turn.answer) throw new Error(t("El modelo no ha contestado. Prueba otra vez.", "The model gave no answer. Try again."));
    if (turn.cut) turn.answer += t("\n[Respuesta cortada por larga]", "\n[Answer cut: too long]");
  }

  return {
    turns, models,
    get model() { return model; },
    setModel(name) { model = name; profile = CPU; },
    get busy() { return !!abort; },
    stop() { abort?.abort(); },
    clear() { abort?.abort(); turns.length = 0; onChange(); },
    async ask(question) {
      if (abort) return;
      const turn = { question, answer: "", error: "", done: false };
      const mine = abort = new AbortController();
      turns.push(turn);
      onChange();
      try {
        await answer(turn, mine.signal);
      } catch (e) {
        turn.error = e.name === "AbortError" ? t("Detenida.", "Stopped.") : e.message;
      }
      turn.done = true;
      abort = null;
      onChange();
    },
  };
}
