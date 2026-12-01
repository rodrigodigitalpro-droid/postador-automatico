// src/intelligence/radar-phrase.ts
//
// M-119c — JUIZ + FRASE do radar de virais, extraído de trigger/discover-viral-
// clips.ts SEM mudança de comportamento. PORQUÊ do move: o radar-autopilot
// (slot de reel do piloto automático) precisa gerar a MESMA frase de
// recontextualização quando o candidato entrou sem ela (429 na varredura), e
// duplicar o prompt criaria duas vozes editoriais divergindo em silêncio. O
// cron de descoberta e o autopilot agora chamam ESTE módulo.
//
// Fica em src/intelligence (não em viral-radar.ts) de propósito: viral-radar.ts
// é fetchers + funções puras testáveis SEM SDK de IA; este arquivo é o único do
// radar que puxa o cliente Gemini.
import { GoogleGenerativeAI } from "@google/generative-ai";
import { withModelFallback } from "../generation/gemini-client.js";
import { judgeGenerationConfig } from "../generation/model-fallback.js";
import { judgeDownDefaultRelevant } from "./viral-radar.js";
import {
  hookPhrasePromptRule,
  pickHookPhrase,
  tweetReelHookMaxWords,
} from "../generation/tweet-reel-hook.js";

/** Subconjunto do candidato que o juiz/fraseador usa (título + contexto). */
export interface PhraseCandidateInput {
  sourcePlatform: string;
  title: string | null;
  author: string | null;
  /** M-168 — descoberta aberta (watchlist X): sem veredito = fail-closed. */
  openDiscovery?: boolean;
}

/**
 * Gera as frases de recontextualização PT-BR em UM ÚNICO lote (1 chamada). Usa
 * withModelFallback (free tier resiliente — flash → flash-lite sob 429). Retorna
 * um array ALINHADO por índice com `candidates` (null onde o modelo não devolveu
 * frase). LANÇA em falha dura (sem chave / 429 persistente / JSON inválido) — o
 * chamador trata (candidatos entram sem frase). NÃO inventa fato além do título.
 */
export async function judgeAndPhraseBatch(
  candidates: readonly PhraseCandidateInput[]
): Promise<
  Array<{ relevant: boolean; phrase: string | null; note: string | null }>
> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY ausente — sem geração de frases");
  }
  const genAI = new GoogleGenerativeAI(apiKey);
  const hookMaxWords = tweetReelHookMaxWords();

  // Lista numerada com título + contexto mínimo (plataforma + autor). NUNCA
  // passamos "fatos" além do título — a frase não pode alegar nada sobre o vídeo.
  const list = candidates
    .map((c, i) => {
      const ctx = [c.title ?? "(sem título)", c.author ? `— ${c.author}` : ""]
        .filter(Boolean)
        .join(" ");
      return `${i + 1}. [${c.sourcePlatform}] ${ctx}`;
    })
    .join("\n");

  // M-111b/c — o lote JULGA a relevância ANTES de frasear. Endurecido após a
  // 2ª varredura (fazendas de conteúdo "história emocional de IA" passaram):
  // critérios com exemplos explícitos e NA DÚVIDA → IRRELEVANTE.
  // M-159 (decisão editorial do fundador, 18/07) — critério (e) ÍMÃ DE
  // AUDIÊNCIA: viral CLARAMENTE FEITO POR IA de apelo amplo/universal conta
  // como relevante mesmo que o TEMA não seja IA (a ponte é "isso foi feito
  // por IA" — um viral amplo puxa o perfil inteiro). E o juiz vira
  // CONSELHEIRO: quando reprova, devolve uma NOTA curta explicando — o
  // humano decide (o card mostra a nota; nunca recusa em silêncio).
  const systemInstruction =
    "Você é o curador EXIGENTE de uma página brasileira sobre FERRAMENTAS DE " +
    "INTELIGÊNCIA ARTIFICIAL (estilo @diegoalmeida.ia). Para CADA vídeo, decida " +
    "se você POSTARIA. RELEVANTE (postaria) = APENAS: (a) showcase " +
    "cinematográfico de ferramenta de IA NOMEADA (Sora, Higgsfield, Kling, Veo, " +
    "Runway...); (b) recriação/meme de IA envolvendo marca, filme, jogo ou " +
    "celebridade CONHECIDA GLOBALMENTE, compreensível só pela imagem; (c) clipe " +
    "tech-viral sobre IA (ex.: 'vídeo revelado como IA'); (d) footage/screen-" +
    "recording ligado a NOTÍCIA QUENTE de IA — vazamento, demo de laboratório, " +
    "momento de keynote, polêmica de empresa de IA (OpenAI, Anthropic, Google...); " +
    // M-159b — cerca REESCRITA após red-team adversarial (18/07): a versão 1
    // ("política partidária") deixava passar guerra cultural ("trad wife vs
    // feminist"), guerra fictícia estetizada ("WW3 hyper-realistic") e corpo-
    // como-debate ("ideal body 1950 vs 2026"). A cerca agora cobre os DOIS
    // ramos e distingue estilo de época (ok) de corpo/ideologia (barrado) —
    // sem matar o caso-modelo do fundador (estilo/visual "1954 vs 2026").
    "(e) ÍMÃ DE AUDIÊNCIA: vídeo CLARAMENTE GERADO POR IA que viralizou com " +
    "apelo amplo e universal MESMO que o tema não seja IA — espetáculo " +
    "visual (cenas impossíveis, transformações, hiper-realismo) OU polêmica " +
    "CONVERSÁVEL: debate de opinião inofensivo que lota os comentários " +
    "(ESTILO DE ÉPOCA tipo '1954 vs 2026' — moda, visual, cultura pop, " +
    "lugares, tecnologia —, nostalgia, 'IA vs humano', 'antes vs agora'). " +
    "A frase faz a ponte ('isso foi 100% feito por IA') e pode convidar o " +
    "debate ('de qual época você é?'); estratégia deliberada da página pra " +
    "atrair audiência nova. CERCA DURA do critério (e) — vale pros DOIS " +
    "ramos; é IRRELEVANTE mesmo feito por IA: política e guerra cultural de " +
    "QUALQUER tipo (gênero, imigração, nacionalismo, classe, 'trad wife vs " +
    "feminist'); guerra REAL OU FICTÍCIA, desastre e sofrimento humano " +
    "('WW3', 'last day of Pompeii'); religião; corpo humano ou atributo " +
    "físico de pessoa como objeto do julgamento ('ideal body', ranking de " +
    "beleza — estilo e moda de época são ok, corpo como debate NÃO é); e " +
    "rage-bait sobre grupo social ('what went wrong with men/women', 'what " +
    "happened to [cidade]'). " +
    "IRRELEVANTE (nunca " +
    "postaria) = fazenda de conteúdo: 'história emocional/inspiracional feita " +
    "com IA', animação infantil/familiar, personagens religiosos ou mitológicos, " +
    "conteúdo de apelo REGIONAL de outra cultura (não global/brasileiro), vlog, " +
    "spam, política divisiva ou tragédia (brand-safety), conteúdo sem NENHUM " +
    "vínculo com IA (nem no tema nem na produção). " +
    "NA DÚVIDA: relevant=false — MAS SEMPRE explique em 'note' (1 frase pt-BR " +
    "curta) POR QUE você não postaria; o dono da página pode discordar e " +
    "montar mesmo assim. " +
    // M-181 (mandato do fundador 24/07, verbatim: "quero que ela faça a frase
    // mesmo com o alerta"): o juiz é CONSELHEIRO, não porteiro do trabalho —
    // reprovar não pode devolver campo VAZIO pro humano preencher à mão. A
    // 'note' segue dizendo por que ele não postaria; a 'phrase' vem pronta pra
    // quem discordar montar em 1 clique. Quem decide é o dono da página.
    "A 'phrase' é OBRIGATÓRIA em TODO item — inclusive quando relevant=false " +
    "(nesse caso ela é a melhor recontextualização POSSÍVEL caso o dono " +
    "discorde da sua avaliação e queira postar mesmo assim; escreva com o " +
    "MESMO capricho, nunca vazia, nunca um pedido de desculpas). " +
    // M-236 — tamanho da frase pela flag TWEET_REEL_HOOK_MAX_WORDS (default
    // 8): ela é o gancho na tela do tweet-reel; 0 volta ao texto de 15–25.
    hookPhrasePromptRule(hookMaxWords) +
    "a tradução/leitura da " +
    "piada, um reframe motivacional sobre IA, OU a ponte 'feito por IA' do " +
    "critério (e). " +
    "REGRA DURA: NUNCA invente um fato além do que o título diz. " +
    // M-134 — caso real: a frase saiu "A Higgsfield_ai, ferramenta criada..."
    // com o handle cru. Nome de marca/autor sempre em forma natural.
    "Escreva nomes de marca/autor de forma NATURAL, sem @ nem underscore " +
    "(escreva 'Higgsfield', nunca 'Higgsfield_ai' nem '@higgsfield_ai'). " +
    "O título pode conter uma seção '[post citado]' — ela também é parte da " +
    "notícia e diz O QUE a ferramenta/novidade faz: seja ESPECÍFICO usando-a. " +
    // M-168 — a watchlist do X entra no MESMO lote: itens [x] têm vídeo e
    // itens [x-text] são posts de TEXTO que viram PRINT do tweet — os
    // critérios são os mesmos (showcase, notícia quente de IA, ímã), só o
    // formato final muda.
    "Itens marcados [x] ou [x-text] são POSTS DO X (tweets): [x] traz vídeo; " +
    "[x-text] é texto puro que virará um PRINT do tweet publicado como imagem " +
    "— julgue pelos MESMOS critérios acima (anúncio/notícia quente de IA vale " +
    "como o critério (d)). " +
    "Responda APENAS JSON válido, sem markdown, EXATAMENTE: " +
    (hookMaxWords > 0
      ? '{"items":[{"i":<número>,"relevant":<true|false>,"phrase":"<frase pt-BR SEMPRE preenchida>","alt":"<variante ainda mais curta>","note":"<motivo curto quando relevant=false; vazio quando true>"}]}'
      : '{"items":[{"i":<número>,"relevant":<true|false>,"phrase":"<frase pt-BR SEMPRE preenchida>","note":"<motivo curto quando relevant=false; vazio quando true>"}]}');

  const prompt = `Vídeos:\n${list}`;

  const result = await withModelFallback((modelName) =>
    genAI
      .getGenerativeModel({
        model: modelName,
        systemInstruction,
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.9,
          ...judgeGenerationConfig(), // M-223 — classificação sem thinking (flag)
        },
      })
      .generateContent(prompt),
    undefined, // modelo primário padrão (GEMINI_MODEL)
    undefined, // reserva padrão (GEMINI_FALLBACK_MODEL)
    // Fase 14 (2a) — o juiz do radar tolera 503/sobrecarga do Gemini: reserva
    // na hora e, se os dois modelos recusarem, espera 15 s e 45 s antes de
    // lançar (antes só o 429 tinha espera e modelo reserva).
    { overload: true }
  );

  const raw = result.response
    .text()
    .trim()
    .replace(/^```(?:json)?\n?/, "")
    .replace(/\n?```$/, "");
  const parsed = JSON.parse(raw) as {
    items?: Array<{
      i?: number;
      relevant?: boolean;
      phrase?: string;
      alt?: string;
      note?: string;
    }>;
  };

  // M-111c/M-168 — default POR FONTE quando o modelo não devolveu veredito do
  // item: descoberta ABERTA (YouTube, watchlist X) = fail-closed; Reddit/
  // manual pré-curados = fail-open. Regra centralizada em
  // judgeDownDefaultRelevant (mesma usada no catch do cron — as duas pontas
  // nunca divergem). Evidência da 2ª varredura: a benevolência deixava
  // fazenda de conteúdo chegar ao painel.
  const byIndex: Array<{
    relevant: boolean;
    phrase: string | null;
    note: string | null;
  }> = candidates.map((c) => ({
    relevant: judgeDownDefaultRelevant(c),
    phrase: null,
    note: null,
  }));
  for (const p of parsed.items ?? []) {
    const idx = Number(p.i) - 1; // itens são 1-based no prompt
    if (!Number.isInteger(idx) || idx < 0 || idx >= candidates.length) continue;
    // M-236 — escolhe o gancho entre a frase e a variante curta (`alt`):
    // a 1ª que cabe no teto; nenhuma cabe → a mais curta + aviso. NUNCA
    // trunca (cortar no meio quebra o sentido da frase).
    const hook = pickHookPhrase([p.phrase, p.alt], hookMaxWords);
    if (!hook.withinLimit && hook.phrase) {
      console.warn(
        `[radar-phrase] M-236: frase do item ${idx + 1} com ${hook.words} palavras (teto ${hookMaxWords}) — mantida sem cortar`
      );
    }
    const phrase = hook.phrase ?? "";
    // M-159 — cap na FONTE (única): o prompt pede 1 frase, mas modelo
    // desobediente pode despejar um parágrafo — 280 chars protege o card
    // (precedente do failReason: slice no assemble-tweet-reel).
    const note =
      typeof p.note === "string" ? p.note.trim().slice(0, 280) : "";
    byIndex[idx] = {
      relevant: p.relevant === true,
      // M-181 — a frase é preservada MESMO com relevant=false (o contrato do
      // prompt agora a exige sempre). Quem decide o que fazer com ela é o
      // chamador: o painel MOSTRA (humano decide), o autopilot IGNORA
      // (resolveRadarPhrase só devolve frase de candidato aprovado).
      phrase: phrase || null,
      // M-159 — a nota só interessa quando o juiz REPROVOU (vira a "opinião"
      // no card, pro humano decidir); aprovado, a própria frase já diz tudo.
      note: p.relevant === true ? null : note || null,
    };
  }
  return byIndex;
}
