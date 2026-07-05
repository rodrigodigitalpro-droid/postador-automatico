/**
 * anim-scene-planner.ts — converte o ROTEIRO (slides = frases faladas) num
 * plano de CENAS TIPADAS do reel animado (M-95). Função PURA, determinística e
 * GRÁTIS (sem IA, sem quota) — é o piso sempre-disponível. Um enriquecedor por
 * LLM pode produzir o MESMO formato (AnimScene[]) por cima depois, sem mudar o
 * renderizador.
 *
 * Princípio-chave (mata a "parede de texto" reclamada pelo fundador): o texto
 * que aparece NA TELA é DISTILADO (manchete curta), enquanto a frase COMPLETA
 * do slide continua sendo a NARRAÇÃO daquela cena (sincronia 1:1). Por isso o
 * planner devolve só o visual; quem casa cena[i] ↔ narração[i] é o video-task.
 *
 * Classificação por cena:
 *   - capa (i=0): usa a frase-gancho (hookFrase). Tem número → "stat"; senão
 *     "statement" (manchete grande).
 *   - final (i=último, se n>1): "cta" (pílula + frase curta).
 *   - miolo: número logo no início → "stat"; enumeração clara → "list"; senão
 *     "statement". "statement" é o default seguro (sempre legível).
 */
import type { AnimScene } from "../media/reel-template.js";

export type { AnimScene };

/** Rótulos curtos (kicker) por posição — evita cena "careca", determinístico. */
const KICKERS = [
  "A VERDADE",
  "O PROBLEMA",
  "A VIRADA",
  "NA PRÁTICA",
  "O PULO DO GATO",
  "O QUE MUDA",
  "RESUMINDO",
];

export interface PlanAnimOptions {
  /** Frase-gancho ALL-CAPS (5-9 palavras) — vira a capa. Ausente → 1º slide. */
  hookFrase?: string;
}

/**
 * Plano de cenas alinhado 1:1 aos slides (cada slide = uma cena, cuja narração
 * é o próprio texto do slide). Slides vazios são ignorados.
 */
export function planAnimScenes(
  slides: string[],
  opts: PlanAnimOptions = {}
): AnimScene[] {
  const clean = (slides || []).map((s) => (s || "").trim()).filter(Boolean);
  if (clean.length === 0) return [];

  const last = clean.length - 1;
  const scenes: AnimScene[] = [];

  for (let i = 0; i < clean.length; i++) {
    const slide = clean[i];
    const kicker = KICKERS[i % KICKERS.length];

    // ── CAPA (i=0): a frase-gancho manda; é a "thumbnail" do reel. ──
    if (i === 0) {
      const cover = (opts.hookFrase || "").trim() || slide;
      const stat = extractStat(cover);
      if (stat) {
        scenes.push({
          type: "stat",
          kicker,
          number: stat.number,
          text: emphasize(distillHeadline(stat.rest, 9)),
        });
      } else {
        scenes.push({
          type: "statement",
          kicker,
          title: emphasize(distillHeadline(cover, 9)),
        });
      }
      continue;
    }

    // ── FINAL (último de vários): CTA. ──
    if (i === last && clean.length > 1) {
      // M-106 #3 — o stripCtaVerb pode deixar um fragmento sem oração ("esse e
      // me segue…"); se o apoio destilado ficar com <3 palavras de conteúdo,
      // cai pra frase INTEIRA destilada (com o verbo) — sentença completa na
      // tela é melhor que fragmento pendurado.
      const support = distillHeadline(stripCtaVerb(slide), 8);
      const supportOk = support.split(/\s+/).filter(Boolean).length >= 3;
      scenes.push({
        type: "cta",
        pill: ctaPill(slide),
        text: emphasize(supportOk ? support : distillHeadline(slide, 8)),
      });
      continue;
    }

    // ── MIOLO: stat > list > statement. ──
    const stat = extractStat(slide);
    if (stat) {
      scenes.push({
        type: "stat",
        kicker,
        number: stat.number,
        // M-107 #3 — dedupe também no STAT: slide "O problema: você paga 5
        // apps..." caía com kicker "O PROBLEMA" E texto "O problema" (visto na
        // prova do reel v4). Mesmo resgate do ramo list.
        text: emphasize(dedupeKickerTitle(kicker, stat.rest, slide, 9)),
      });
      continue;
    }

    // Vira LISTA só com ≥3 itens, OU com um título EXPLÍCITO ("Título: a, b").
    // Sem título e com só 2 fragmentos, o título caía no slide inteiro e DUPLICAVA
    // o 1º item (cena feia) — nesse caso é melhor um statement.
    const items = splitList(slide);
    const lt = listTitle(slide);
    if (items.length >= 3 || (lt && items.length >= 2)) {
      scenes.push({
        type: "list",
        kicker,
        // M-107 #3 — mata kicker==título: se o título destilado repetir o kicker,
        // re-destila do CONTEÚDO do slide (texto após o separador forte).
        title: emphasize(dedupeKickerTitle(kicker, lt || slide, slide, 7)),
        items: items.slice(0, 4).map((it) => distillHeadline(it, 6)),
      });
      continue;
    }

    scenes.push({
      type: "statement",
      kicker,
      // M-107 #3 — idem para statement: o espaço nobre central carrega o
      // CONTEÚDO, nunca repete o rótulo da pílula ("O PROBLEMA" + "O problema").
      title: emphasize(dedupeKickerTitle(kicker, slide, slide, 9)),
    });
  }

  return scenes;
}

/* ─────────────────────────── helpers (exportados p/ teste) ─────────────────────────── */

const FILLER_LEAD =
  /^(e|mas|então|entao|aí|ai|olha|veja|sabe|tipo|enfim|ou seja|por isso|agora|daí|dai)\b[\s,:-]*/i;

// M-106 #3 — palavras de LIGAÇÃO que não podem sobrar penduradas na PONTA da
// manchete: o corte duro em N palavras produzia "esse e me segue que todo dia
// eu" parado na tela (visto no frame do CTA do demo — amadorismo gritante).
const STOP_TAIL = new Set([
  "e", "que", "o", "a", "os", "as", "de", "do", "da", "dos", "das", "em",
  "no", "na", "nos", "nas", "um", "uma", "uns", "umas", "pra", "pro", "para",
  "com", "por", "sem", "se", "seu", "sua", "meu", "minha", "mas", "ou",
  "quando", "enquanto", "porque", "pois", "até", "ate", "eu", "você", "voce",
  "te", "me", "é", "foi", "são", "sao", "ser", "tá", "ta", "está", "esta",
  "vai", "vão", "vao", "tem", "como", "onde", "quem", "qual", "esse", "essa",
  "isso", "este", "aquele", "aquela", "aquilo", "cada", "já", "ja", "só",
  "so", "também", "tambem", "ainda", "aí", "ai", "então", "entao", "sobre",
  "entre", "depois", "antes",
]);
// Conectores puros que não abrem manchete ("e me segue…" após o stripCtaVerb).
const STOP_LEAD = new Set([
  "e", "que", "mas", "ou", "aí", "ai", "então", "entao", "também", "tambem",
  "esse", "essa", "isso", "pois",
]);
const normWord = (w: string) => w.toLowerCase().replace(/[.,;:!?…]+$/u, "");

/**
 * Distila um texto FALADO numa MANCHETE curta de tela: 1ª oração, sem filler de
 * abertura, limitada a `maxWords` palavras, sem pontuação final. NUNCA vazio
 * (cai no texto original aparado). M-106 #3: nunca começa nem termina em
 * palavra de ligação (recua até palavra de conteúdo).
 */
export function distillHeadline(text: string, maxWords = 8): string {
  let s = (text || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  // 1ª oração: corta no 1º limite forte (.!?…) ou separador de cláusula longa.
  const sentence = s.split(/(?<=[.!?…])\s/)[0] || s;
  s = sentence.trim();
  // remove filler de abertura ("e ", "mas ", "olha ", ...)
  s = s.replace(FILLER_LEAD, "").trim();
  // se ainda muito longo, corta no 1º separador de cláusula (vírgula/—/;/:)
  const words0 = s.split(/\s+/);
  if (words0.length > maxWords) {
    const clausal = s.split(/[,;:—–]/)[0].trim();
    if (clausal && clausal.split(/\s+/).length <= maxWords) s = clausal;
  }
  // limite duro de palavras
  let words = s.split(/\s+/).filter(Boolean);
  if (words.length > maxWords) words = words.slice(0, maxWords);
  // M-106 #3 — apara as pontas até palavra de CONTEÚDO. Se sobrar curto demais
  // (<2), mantém o corte original: conector pendurado é ruim, manchete de 1
  // palavra é pior.
  const trimmed = [...words];
  while (
    trimmed.length > 2 &&
    STOP_TAIL.has(normWord(trimmed[trimmed.length - 1]))
  ) {
    trimmed.pop();
  }
  while (trimmed.length > 2 && STOP_LEAD.has(normWord(trimmed[0]))) {
    trimmed.shift();
  }
  if (trimmed.length >= 2) words = trimmed;
  return words
    .join(" ")
    .replace(/[.,;:!?…\s]+$/u, "")
    .trim();
}

/** Normaliza p/ comparação: minúsculo, sem acento, sem pontuação de borda, trim. */
function normForCompare(s: string): string {
  return (s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // remove diacríticos combinantes
    .toLowerCase()
    .replace(/[*]/g, "") // ignora marcadores de **negrito**
    .replace(/[.,;:!?…"'()–—-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * M-107 #3 — impede que o título central do beat REPITA o rótulo da pílula
 * (kicker). Se o título candidato destilado, normalizado, for IGUAL ao kicker
 * OU um PREFIXO dele (kicker "O PROBLEMA" ⊃ título "O problema"), o título é
 * RE-DESTILADO do CONTEÚDO do slide:
 *   - texto APÓS o primeiro separador forte (dois-pontos/ponto/travessão);
 *   - se não houver separador, pula as 2 primeiras palavras do slide.
 * Sem duplicação → devolve o título destilado normal (intacto). Nunca vazio
 * (cai no destilado original se o resgate ficar curto demais). PURA.
 */
export function dedupeKickerTitle(
  kicker: string,
  titleSource: string,
  slideText: string,
  maxWords = 8
): string {
  const base = distillHeadline(titleSource, maxWords);
  const k = normForCompare(kicker);
  if (!k) return base;
  const t = normForCompare(base);
  // duplicação = título == kicker, OU um é PREFIXO do outro (cobre kicker "O
  // PROBLEMA" ⊃ título "O problema", e título "O problema todo mundo" ⊃ kicker).
  const dup =
    t.length > 0 &&
    (t === k || t.startsWith(k + " ") || k.startsWith(t + " "));
  if (!dup) return base;
  // resgate: conteúdo após o 1º separador forte do slide.
  const slide = (slideText || "").trim();
  const sep = slide.search(/[:：]|\s[–—]\s|(?<=\S)\.\s/);
  let rescue = "";
  if (sep >= 0) {
    // pega o restante após o separador encontrado
    const afterColon = slide.replace(/^[^:：]*[:：]\s*/, "");
    const afterDash = slide.replace(/^.*?\s[–—]\s/, "");
    const afterDot = slide.replace(/^[^.]*\.\s+/, "");
    // escolhe o resgate mais curto que NÃO seja o slide inteiro (o corte ocorreu)
    const cands = [afterColon, afterDash, afterDot]
      .map((c) => c.trim())
      .filter((c) => c && normForCompare(c) !== normForCompare(slide));
    rescue = cands.sort((a, b) => a.length - b.length)[0] || "";
  }
  if (!rescue) {
    // sem separador → pula as 2 primeiras palavras
    rescue = slide.split(/\s+/).slice(2).join(" ").trim();
  }
  const rescued = distillHeadline(rescue, maxWords);
  // se o resgate ficou vazio ou ainda duplica, mantém o destilado base (nunca vazio)
  if (!rescued || normForCompare(rescued) === k) return base;
  return rescued;
}

/**
 * M-107 #4/#5 — WORDMARK a partir de um domínio: tira o esquema/www e o TLD,
 * pega o rótulo principal e capitaliza a 1ª letra ("canva.com"→"Canva",
 * "https://www.chat.openai.com/"→"Openai"). PURA. String vazia → "".
 */
export function toolWordmarkFromDomain(domain: string): string {
  let d = (domain || "").trim().toLowerCase();
  if (!d) return "";
  // remove esquema, path, query e www.
  d = d.replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "").replace(/^www\./, "");
  if (!d) return "";
  const parts = d.split(".").filter(Boolean);
  if (parts.length === 0) return "";
  // o rótulo principal é o penúltimo segmento (antes do TLD); se só houver 1, é ele.
  const label = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  if (!label) return "";
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Token de número/estatística "punchy" perto do início → {number, rest}. null se não houver. */
export function extractStat(
  text: string
): { number: string; rest: string } | null {
  const s = (text || "").trim();
  if (!s) return null;
  // R$ X | X% | Xx | X mil/milhões/bi/k | X horas/min/dias/anos
  const re =
    /(R\$\s?\d[\d.,]*|\d[\d.,]*\s?(?:%|x\b|k\b|mil|milh(?:ão|ões|ao|oes)|bilh(?:ão|ões|ao|oes)|bi\b|horas?|h\b|minutos?|min\b|seg(?:undos?)?|dias?|anos?|reais)?)/i;
  const m = re.exec(s);
  if (!m) return null;
  // só conta como STAT se o número está perto do começo (manchete numérica),
  // senão é número solto no meio da frase (não vira destaque visual gigante).
  if (m.index > 40) return null;
  const number = m[1].replace(/\s+/g, " ").trim();
  // precisa ter dígito (evita capturar "x" isolado etc.)
  if (!/\d/.test(number)) return null;
  // NÃO é estatística se for um número de VERSÃO (decimal puro sem unidade):
  // "Gemini 3.5", "GPT-5.6", "Claude 4.8" — renderizar um número gigante (e ainda
  // arredondado, 3.5→"4") fica sem sentido. Decimal com unidade ("3,5%") é mantido.
  if (/^\d+[.,]\d+$/.test(number)) return null;
  const rest = (s.slice(0, m.index) + s.slice(m.index + m[1].length))
    .replace(/\s+/g, " ")
    .replace(/^[\s,;:–—-]+/, "")
    .trim();
  return { number, rest: rest || s };
}

/** Quebra um texto em itens SE houver enumeração clara (bullets/números/;//). */
export function splitList(text: string): string[] {
  const s = (text || "").trim();
  if (!s) return [];
  // marcadores explícitos primeiro
  let parts: string[] = [];
  if (/[•·▪]/.test(s)) {
    parts = s.split(/[•·▪]/);
  } else if (/\b\d+\s*[.)]\s+/.test(s)) {
    // "1. ... 2. ..." / "1) ... 2) ..."
    parts = s.split(/\b\d+\s*[.)]\s+/);
  } else if (/\s+[–—-]\s+/.test(s) && s.split(/\s+[–—-]\s+/).length >= 3) {
    parts = s.split(/\s+[–—-]\s+/);
  } else if (s.includes(";")) {
    parts = s.split(";");
  } else {
    return [];
  }
  return parts.map((p) => p.trim()).filter((p) => p.split(/\s+/).length >= 1 && p.length > 1);
}

/** Título de uma cena de lista: o trecho ANTES do 1º marcador (ou ""). */
function listTitle(text: string): string {
  const s = (text || "").trim();
  const m = /^(.*?)[:：]\s*/.exec(s);
  if (m && m[1] && m[1].split(/\s+/).length <= 8) return m[1].trim();
  return "";
}

/** **negrita** a palavra de conteúdo mais longa (≥5 letras) p/ o destaque colorido. */
export function emphasize(text: string): string {
  const s = (text || "").trim();
  if (!s || s.includes("**")) return s; // já tem destaque
  const tokens = s.split(/\s+/);
  let bestIdx = -1;
  let bestLen = 4; // só destaca se houver palavra ≥5
  for (let i = 0; i < tokens.length; i++) {
    const wordLen = tokens[i].replace(/[^\p{L}\p{N}]/gu, "").length;
    if (wordLen > bestLen) {
      bestLen = wordLen;
      bestIdx = i;
    }
  }
  if (bestIdx < 0) return s;
  tokens[bestIdx] = "**" + tokens[bestIdx] + "**";
  return tokens.join(" ");
}

const CTA_VERB =
  /\b(siga|segue|comenta|comente|salva|salve|compartilha|compartilhe|curte|curta|clica|clique|acesse|acessa|baixa|baixe|começa|comece|comeca|começe|inscreva|inscreve)\b/i;

/** Rótulo da pílula do CTA, derivado do verbo do slide (default "Comece agora"). */
function ctaPill(slide: string): string {
  const s = (slide || "").toLowerCase();
  if (/\bsiga|segue\b/.test(s)) return "Siga pra mais";
  if (/\bsalv/.test(s)) return "Salva esse";
  if (/\bcomenta|comente\b/.test(s)) return "Comenta aí";
  if (/\bcompartilh/.test(s)) return "Compartilha";
  if (/\binscrev/.test(s)) return "Inscreva-se";
  return "Comece agora";
}

/** Remove o verbo-de-CTA do começo pra sobrar a frase de apoio. */
function stripCtaVerb(slide: string): string {
  const s = (slide || "").trim();
  return s.replace(CTA_VERB, "").replace(/^[\s,:;–—-]+/, "").trim() || s;
}
