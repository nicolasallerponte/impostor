// Chat con un modelo local (Ollama) sobre el PDF abierto. Aquí no hay interfaz: eso está en viewer.js.
const OLLAMA = "http://127.0.0.1:11434";
export const MODEL = "qwen3.5:4b"; // Si no está instalado, se usa el primero que haya.

// Sin gráfica, lo lento es que el modelo lea: un PDF corto se le pasa entero y de uno largo, solo lo relacionado.
const WHOLE = 6_000; // caracteres
const EXCERPTS = 2_800;
const CHUNK = 560;
const MEMORY = 6; // preguntas anteriores que recuerda
const OPTIONS = { num_ctx: 8192, num_predict: 400, temperature: 0.2 };

const STOP = new Set(("que cual cuales como cuando cuanto cuanta cuantos cuantas donde quien para por con sin los las una uno unos unas del " +
  "sobre este esta esto estos estas ese esa eso hay son fue ser esta mas pero sus the what which how when where who and for with from this that are was").split(" "));
const BROAD = /\b(resum\w*|sintesis|de que (va|trata|habla)|puntos? (clave|principal\w*)|ideas? principal\w*|summar\w*|about|main points?)\b/;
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
  return chunks;
}

/** Fragmentos más relacionados con la pregunta (BM25), en el orden del documento. */
function pick(chunks, question, previous, currentPage) {
  const max = Math.floor(EXCERPTS / CHUNK);
  const q = plain(question);
  if (BROAD.test(q) && !HERE.test(q)) {
    const step = Math.max(1, chunks.length / max);
    return Array.from({ length: Math.min(max, chunks.length) }, (_, i) => chunks[Math.floor(i * step)]);
  }
  const weights = new Map(terms(previous).map(w => [w, 0.4]));
  for (const w of terms(question)) weights.set(w, 1);
  const average = chunks.reduce((sum, c) => sum + c.terms.length, 0) / chunks.length || 1;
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
  const best = chunks.slice(1).sort((a, b) => scores.get(b) - scores.get(a)).slice(0, max - 1);
  // El principio va siempre: suele decir qué es el documento.
  return [chunks[0], ...best].sort((a, b) => chunks.indexOf(a) - chunks.indexOf(b));
}

export function createChat({ t, getPdf, getPage, onChange }) {
  const turns = [];
  let shown = -1;
  let pending = null;
  let source = null;
  let warming = null;

  const document = () => (source ??= readPages(getPdf()).then(pages => {
    const text = pages.map((p, i) => mark(i + 1, p)).join("\n");
    const empty = pages.join("").replace(/\s/g, "").length < 20;
    return { empty, whole: text.length <= WHOLE ? text : null, chunks: split(pages) };
  }));

  const system = ({ whole }) => t(
    "Respondes preguntas sobre un PDF. Usa solo lo que dice el documento; si no lo dice, dilo. Contesta en el idioma de la pregunta, en una a tres frases, sin formato ni introducciones, y termina con la página entre paréntesis, por ejemplo (p. 3). Da más detalle solo si te lo piden.",
    "You answer questions about a PDF. Use only what the document says; if it does not say it, say so. Answer in the language of the question, in one to three sentences, with no formatting or preamble, and end with the page in parentheses, for example (p. 3). Give more detail only if asked.",
  ) + (whole ? `\n\n${t("DOCUMENTO", "DOCUMENT")}:\n${whole}` : "");

  async function request(path, body, signal) {
    let response;
    try {
      response = await fetch(OLLAMA + path, body && { method: "POST", body: JSON.stringify(body), signal });
    } catch (e) {
      if (e.name === "AbortError") throw e;
      throw new Error(t("Ollama no está abierto. Ábrelo y vuelve a pulsar Intro.", "Ollama is not running. Open it and press Enter again."));
    }
    if (!response.ok) throw new Error(`Ollama: ${(await response.json().catch(() => ({}))).error ?? response.status}`);
    return response;
  }

  async function findModel() {
    const { models = [] } = await (await request("/api/tags")).json();
    const names = models.map(m => m.name).filter(n => !/embed/.test(n));
    const name = names.find(n => n === MODEL) ?? names[0];
    if (!name) throw new Error(t(`Falta el modelo. Instálalo con: ollama pull ${MODEL}`, `Model missing. Install it with: ollama pull ${MODEL}`));
    return name;
  }

  const payload = (model, messages) => ({ model, messages, think: false, keep_alive: "15m", options: OPTIONS });

  /** Carga el modelo y le adelanta la lectura del PDF mientras se escribe la primera pregunta. */
  function warm() {
    warming ??= (async () => {
      const doc = await document();
      if (doc.empty) return;
      const body = payload(await findModel(), [{ role: "system", content: system(doc) }, { role: "user", content: "?" }]);
      await (await request("/api/chat", { ...body, stream: false, options: { ...OPTIONS, num_predict: 1 } })).json();
    })().catch(() => { warming = null; }); // El fallo se cuenta al preguntar.
  }

  async function answer(turn, signal) {
    const doc = await document();
    if (doc.empty) throw new Error(t("Este PDF no tiene texto: parece escaneado.", "This PDF has no text: it looks scanned."));
    const model = await findModel();
    await warming;
    if (signal.aborted) return;
    const history = turns.filter(x => x !== turn).slice(-MEMORY);
    const excerpts = doc.whole ? "" : pick(doc.chunks, turn.question, history.at(-1)?.question ?? "", getPage())
      .map(c => mark(c.page, c.text)).join("\n");
    const response = await request("/api/chat", payload(model, [
      { role: "system", content: system(doc) },
      ...history.flatMap(x => [{ role: "user", content: x.question }, { role: "assistant", content: x.answer }]),
      { role: "user", content: excerpts ? `${t("FRAGMENTOS DEL DOCUMENTO", "DOCUMENT EXCERPTS")}:\n${excerpts}\n\n${t("PREGUNTA", "QUESTION")}: ${turn.question}` : turn.question },
    ]), signal);
    let rest = "";
    const read = line => {
      if (!line.trim()) return;
      const data = JSON.parse(line);
      if (data.error) throw new Error(`Ollama: ${data.error}`);
      turn.answer += data.message?.content ?? "";
    };
    for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + text).split("\n");
      rest = lines.pop();
      lines.forEach(read);
      onChange();
    }
    read(rest);
    turn.answer = turn.answer.replace(/\*\*|^#+ /gm, "").trim();
    if (!turn.answer) throw new Error(t("El modelo no ha contestado. Prueba otra vez.", "The model gave no answer. Try again."));
  }

  async function ask(question) {
    pending?.abort.abort();
    const turn = { question, answer: "", abort: new AbortController() };
    pending = turn;
    shown = -1;
    onChange();
    try {
      await answer(turn, turn.abort.signal);
      if (pending !== turn) return;
      turns.push(turn);
      shown = turns.length - 1;
      pending = null;
    } catch (e) {
      if (pending !== turn) return;
      turn.error = e.message;
    }
    onChange();
  }

  return {
    warm, ask,
    /** Pasa a otra respuesta, dando la vuelta como las flechas de buscar. */
    move(step) {
      if (!turns.length || (pending && !pending.error)) return;
      pending = null;
      shown = shown < 0 ? turns.length - 1 : (shown + step + turns.length) % turns.length;
      onChange();
    },
    /** Lo que hay que enseñar para la pregunta escrita en la barra. */
    view(question) {
      const turn = pending?.question === question ? pending : turns[shown]?.question === question ? turns[shown] : null;
      const done = turn && turn !== pending;
      return {
        count: done ? `${shown + 1}/${turns.length}` : "0/0",
        text: turn ? turn.error ?? (turn.answer || "…") : "",
        canMove: turns.length > (done ? 1 : 0) && (!pending || !!pending.error),
        canAsk: !!question && (!turn || !!turn.error),
        question: turns[shown]?.question,
      };
    },
  };
}
