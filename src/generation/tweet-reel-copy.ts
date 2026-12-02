// src/generation/tweet-reel-copy.ts
//
// M-129 — LEGENDA ESPECÍFICA DA NOTÍCIA pro tweet-reel.
// M-188 — ENTREGA A LISTA quando a fonte é uma lista enumerada.
//
// PROBLEMA ORIGINAL (M-129): a legenda do tweet-reel era genérica (frase +
// crédito + CTA fixa) — desperdiça a notícia que o próprio reel carrega.
//
// PROBLEMA M-188 (queixa do fundador, 29/07): "essa notícia deveria listar os
// 11 git e seus links como descreve a notícia mas não veio". O motor recebia
// um tweet que ERA uma lista enumerada (11 GitHub repos) e gerava uma legenda
// que prometia "uma lista de 11" mas entregava apenas 3 destaques —
// tease-sem-entrega. Quando a FONTE É UMA LISTA, o VALOR É A LISTA.
//
// REGRAS DA CASA (inegociáveis, espelhadas no prompt E em validação
// determinística — defesa dupla):
//   • GROUNDING DURO: só fatos presentes no texto do tweet — nada inventado,
//     nenhum número/data que não esteja lá;
//   • M-188 LISTA: quando detectSourceList acha N itens, o prompt instrui a IA
//     a entregar TODOS os N itens (nome + o que faz). Se a lista completa não
//     couber (≤IG_CAPTION_LIMIT chars), entrega quantos couberem + aviso
//     honesto de que o restante está na fonte;
//   • TRAVA DE NOMES (M-188): os nomes na legenda são validados deterministicamente
//     contra o texto da fonte (caixa/acento normalizados). Nome inventado pela
//     IA é descartado no parseTweetReelCopy com log. SOMENTE nomes que existem
//     na fonte passam — nunca a IA pode fabricar um projeto que não está lá;
//   • LINKS (decisão M-188): no Instagram, links na legenda NÃO são clicáveis.
//     11 URLs longas poluem e não agregam. A legenda entrega NOME + descrição
//     (pesquisável). O "Fonte original:" do bloco de crédito já aponta o
//     usuário para o post onde todos os links estão listados. Não colocamos
//     URLs da IA (inventadas) nem URLs extraídas na legenda — só na fonte;
//   • CTA HONESTA: 1 CTA de engajamento (pergunta OU salvar) — NUNCA
//     link-na-bio/DM/prometer material (detectHardSlopInText barra). M-227:
//     com CTA_COMMENT_MODE, a CTA vira pergunta FECHADA de baixo atrito;
//   • o CRÉDITO da fonte NUNCA vem da IA — o motor appenda deterministicamente
//     (composeTweetReelCaption em src/media/tweet-reel-caption.ts), por isso o
//     prompt PROÍBE a IA de escrever crédito/URL;
//   • hashtags passam por sanitizeHashtags (denylist de genéricas + teto de 5, M-233).
//
// FALHA GRACIOSA SEMPRE: qualquer erro (sem chave, quota persistente, JSON fora
// do contrato, slop) → null → o caller cai na legenda determinística de hoje.
import { GoogleGenerativeAI } from "@google/generative-ai";
import { withModelFallback } from "./gemini-client.js";
import { detectHardSlopInText, sanitizeHashtags } from "./anti-slop-guard.js";
// M-201 — anti-fórmula: o post não pode ser previsível na ESTRUTURA (mesma
// abertura, mesma pergunta final, mesmas muletas de gerador).
import {
  buildFormulaPromptBlock,
  detectFormulaRepetition,
  // M-227 — CTA de comentário de baixo atrito (flag CTA_COMMENT_MODE).
  classifyCta,
  ctaCommentModeEnabled,
  shouldOmitCta,
  CLOSED_QUESTION_CTA_DIRECTIVE,
} from "./formula-guard.js";
// M-234 — primeira linha que prende sozinha (≤ 125 caracteres antes do "mais").
import {
  FIRST_LINE_PROMPT_RULE,
  firstLineGuardEnabled,
  firstLineIssue,
} from "./first-line-guard.js";
import { stripMarkdown } from "../orchestration/publication-row.js";
import {
  detectSourceList,
  formatSourceListForPrompt,
  type SourceListResult,
} from "./source-list.js";
// Fase 14 (3b) — a regra do gancho leigo da tela (regra 3 do Cérebro Viral).
import { hookPhrasePromptRule } from "./tweet-reel-hook.js";

export interface TweetReelCopyInput {
  /** Texto do tweet — a NOTÍCIA (title do candidato). Única fonte de fatos. */
  tweetText: string;
  /** Frase de recontextualização que já aparece NO VÍDEO (contexto, não repetir). */
  phrase: string;
  /** @handle do autor do tweet (só contexto — o crédito é do motor). */
  author?: string | null;
  /** Nicho da conta (condiciona tom/hashtags). */
  niche?: string | null;
  /** Idioma da legenda. Default: português do Brasil. */
  language?: string;
  /**
   * M-201 — legendas dos posts recentes da conta. Alimentam o bloco
   * <anti_formula> (aberturas/CTAs já usadas) e a cota de posts sem pergunta
   * final. Ausente/vazio = comportamento anterior, byte a byte.
   */
  recentCaptions?: readonly string[];
  /**
   * M-227 — diretiva de CTA explícita do chamador (prevalece sobre a regra de
   * CTA do system). Ausente: com CTA_COMMENT_MODE ligada usa a pergunta
   * fechada de baixo atrito (CLOSED_QUESTION_CTA_DIRECTIVE); desligada, nada
   * muda. Em AMBOS os casos a cota de posts sem CTA do M-201 (shouldOmitCta)
   * vence: post que deve sair sem pergunta não recebe diretiva.
   */
  ctaDirective?: string;
  /**
   * Fase 14 (3b) — pede, na MESMA chamada, o gancho leigo da tela (2 opções,
   * em `ganchos`). Só a fila automática da conta do dono com
   * TWEET_REEL_HOOK_STYLE=leigo manda; ausente = o pedido e a resposta de
   * antes, byte a byte. Quem valida o gancho é o chamador (validateHook).
   */
  ganchoNaTela?: { maxPalavras: number };
}

// M-188 — limite de caracteres do Instagram (2200). A legenda do tweet-reel
// actual é ~508 chars; uma lista de 11 itens curtos cabe folgado (~800-1000).
// O piso garante que não cortamos por erro de cálculo.
const IG_CAPTION_LIMIT = 2200;

export interface TweetReelCopy {
  /** Legenda curta (2-4 linhas) específica da notícia — SEM crédito/URL. */
  caption: string;
  /** Hashtags específicas do assunto, já sanitizadas (sem genéricas, ≤5 — M-233). */
  hashtags: string[];
  /**
   * Fase 14 (3b) — as opções do gancho leigo da tela, na ordem do modelo (a
   * melhor primeiro), ainda SEM validar. Só existe quando o chamador pediu
   * (ganchoNaTela); a copy sem o pedido não ganha a chave.
   */
  ganchos?: string[];
}

/**
 * Fase 14 (2a) — por que a legenda específica NÃO saiu (o post cai na
 * determinística):
 *   • "erro-api" — o modelo não pôde ser consultado: sem chave, sobrecarga ou
 *     cota que persistiram depois da escada, rede. Tentar de novo mais tarde
 *     pode resolver;
 *   • "fora-do-contrato" — não há legenda aproveitável: o modelo respondeu e a
 *     resposta foi descartada (sem texto/bloqueada, JSON inválido, tamanho,
 *     slop, nome inventado), ou a entrada veio sem o texto do tweet (nada para
 *     ancorar).
 */
export type TweetReelCopyFailure = "erro-api" | "fora-do-contrato";

/** Fase 14 (2a) — a copy OU o motivo de ela não existir (nunca os dois). */
export type TweetReelCopyOutcome =
  | { copy: TweetReelCopy; motivo: null }
  | { copy: null; motivo: TweetReelCopyFailure; detalhe: string };

// Temperatura moderada: copy de notícia pede fidelidade ao fato (grounding),
// não a criatividade máxima do gerador de posts autorais (0.95).
const COPY_TEMPERATURE = 0.7;

// Guardas de forma da caption (determinísticas): abaixo do piso é lixo de
// parse ("ok"); acima do teto é redação — o formato pedido é 2-4 linhas curtas.
const MIN_CAPTION_CHARS = 20;
const MAX_CAPTION_CHARS = 600;

// As regras da casa VIVEM aqui por extenso porque o modelo só vê o prompt — a
// defesa determinística (parseTweetReelCopy) cobre quando ele desobedece.
const TWEET_REEL_COPY_SYSTEM =
  "Você escreve a LEGENDA de Instagram de um reel de notícia de uma página " +
  "brasileira sobre ferramentas de IA. O reel mostra um vídeo viral com o texto " +
  "de um tweet — o tweet é a notícia. Escreva uma legenda ESPECÍFICA desta " +
  "notícia, com 2 a 4 linhas curtas: GANCHO forte na primeira linha + o que " +
  "aconteceu. GROUNDING DURO: use SOMENTE fatos que estão no texto do tweet. " +
  "NUNCA invente nada — nenhum número, data, nome, valor ou detalhe que não " +
  "esteja literalmente lá; na dúvida, omita. O texto do tweet pode conter uma " +
  "seção '[post citado]' — ela também é parte da notícia e costuma dizer O QUE " +
  "a ferramenta/novidade faz: seja ESPECÍFICO (nomeie a feature/ferramenta em " +
  "vez de dizer 'uma função'). Escreva nomes de marca/autor de forma NATURAL, " +
  "sem @ nem underscore (escreva 'Higgsfield', nunca 'Higgsfield_ai'). " +
  "Feche com UM ÚNICO CTA de " +
  "engajamento: OU uma pergunta pro leitor, OU um convite pra salvar/" +
  "compartilhar — nunca os dois. PROIBIDO (regra da casa): prometer 'link na " +
  "bio'/'link no perfil', prometer envio por DM/direct/comentário, prometer " +
  "guia/PDF/material, escrever qualquer URL ou domínio. NÃO escreva o crédito " +
  "da fonte ('via @autor', 'fonte original') — o sistema adiciona o crédito " +
  "depois, sozinho. Sem markdown (nada de ** ou *), sem hashtag dentro da " +
  "caption. Em 'hashtags', liste de 3 a 5 hashtags (M-233: o Instagram aceita no máximo 5 por post) ESPECÍFICAS do assunto da " +
  "notícia (ferramenta/empresa/evento nomeados), minúsculas, sem '#', as mais " +
  "específicas primeiro. NUNCA genéricas (fyp, viral, reels, ia sozinha). " +
  "Responda APENAS JSON válido, sem markdown, EXATAMENTE: " +
  '{"caption":"<legenda>","hashtags":["<tag1>","<tag2>"]}';

// M-188 — instrução adicional ao system quando a fonte é uma LISTA enumerada.
// Bloco separado para facilitar leitura e teste do modo lista.
const TWEET_REEL_LIST_SYSTEM_ADDON =
  " MODO LISTA (instrução prioritária, prevalece sobre as anteriores quando " +
  "aplicável): a fonte é uma LISTA ENUMERADA. O VALOR É A LISTA — entregar " +
  'só "destaques" mata o motivo de salvar o post. ENTREGUE TODOS os itens ' +
  "que couberem (nome + o que faz em 1 frase curta), na ordem original. " +
  "SOMENTE os nomes que estão na lista de itens fornecida — NUNCA invente " +
  "nomes que não estejam lá. Se a lista completa não couber na legenda, " +
  "entregue quantos couberem e adicione uma linha honesta dizendo que os " +
  "restantes estão na fonte original (ex.: '+ X mais na fonte original.'). " +
  "NUNCA prometa 'uma lista de N' e entregue menos SEM esse aviso. " +
  "PROIBIDO escrever URLs — só nomes (pesquisáveis) e descrições curtas.";

/** Fase 14 (3b) — formato da resposta quando o gancho da tela também é pedido. */
const FORMATO_COM_GANCHO =
  '{"caption":"<legenda>","hashtags":["<tag1>","<tag2>"],"gancho":["<opção 1>","<opção 2>"]}';

/** Fase 14 (3b) — no máximo 3 opções de gancho, de até 120 caracteres cada. */
const MAX_OPCOES_DE_GANCHO = 3;
const MAX_CHARS_DO_GANCHO = 120;

/**
 * Fase 14 (3b) — o pedido do gancho leigo da tela, somado ao system (PURA,
 * exportada p/ teste). Vem por último porque muda o formato da resposta.
 */
export function ganchoNaTelaAddon(maxPalavras: number): string {
  return (
    "GANCHO DA TELA (pedido extra deste post): além da legenda, escreva o texto que vai " +
    "ESCRITO NA TELA do vídeo, em letras grandes, no lugar da frase de recontextualização. " +
    hookPhrasePromptRule(maxPalavras, "leigo") +
    "Escreva em caixa normal (maiúscula só no começo da frase e nos nomes próprios), sem " +
    "emoji, sem aspas e sem ponto final. Dê 2 opções em 'gancho', a melhor primeiro; a " +
    "legenda não repete o gancho palavra por palavra. Neste post, responda APENAS JSON " +
    `válido, sem markdown, EXATAMENTE: ${FORMATO_COM_GANCHO}`
  );
}

/** Prompt do usuário (PURA, exportada p/ teste — padrão dos vizinhos). */
export function buildTweetReelCopyPrompt(
  input: TweetReelCopyInput,
  sourceList?: SourceListResult
): string {
  const lines = [
    `Idioma da legenda: ${input.language?.trim() || "português do Brasil"}.`,
    input.niche?.trim() ? `Nicho da página: ${input.niche.trim()}.` : "",
    input.author?.trim()
      ? `Autor do tweet (só contexto — NÃO escreva crédito): ${input.author.trim()}.`
      : "",
    `Frase de recontextualização que já aparece NO VÍDEO (não repita literalmente): """${input.phrase.trim()}"""`,
    `Texto do tweet (a notícia — sua ÚNICA fonte de fatos):\n"""${input.tweetText.trim()}"""`,
  ];

  // M-188 — quando a fonte é lista, injeta os itens extraídos como instrução
  // explícita. A IA recebe a lista pré-processada e deve incluir TODOS os nomes
  // que couberem — o grounding é duplo: prompt instrui + parseTweetReelCopy
  // valida deterministicamente que os nomes existem na fonte.
  if (sourceList && sourceList.items.length > 0) {
    const itemsBlock = formatSourceListForPrompt(sourceList);
    lines.push(
      `\nMODO LISTA ATIVADO: a fonte anuncia ${sourceList.announcedCount} itens. ` +
        `Foram extraídos ${sourceList.items.length} item(s). ` +
        `ENTREGUE TODOS na legenda (nome + o que faz). ` +
        `SOMENTE os nomes abaixo — NUNCA invente outros:\n${itemsBlock}`
    );
  }

  return lines.filter(Boolean).join("\n");
}

/**
 * M-227 — a diretiva de CTA efetiva deste post, ou null. Explícita do
 * chamador > padrão do modo comentário (flag) > nenhuma. A cota M-201 vence
 * sempre: se o histórico manda omitir a CTA, não há diretiva.
 */
export function resolveTweetReelCtaDirective(
  input: TweetReelCopyInput
): string | null {
  const explicita = input.ctaDirective?.trim();
  const diretiva =
    explicita || (ctaCommentModeEnabled() ? CLOSED_QUESTION_CTA_DIRECTIVE : "");
  if (!diretiva) return null;
  if (shouldOmitCta(input.recentCaptions ?? [])) return null;
  return diretiva;
}

/**
 * System instruction completo (PURA salvo a leitura das flags M-227/M-234;
 * exportada p/ teste). Sem CTA_COMMENT_MODE, sem ctaDirective e com
 * FIRST_LINE_GUARD=off é byte a byte o de antes.
 */
export function buildTweetReelSystemInstruction(
  input: TweetReelCopyInput,
  sourceList?: SourceListResult | null
): string {
  // M-188 — quando é lista, o system instruction recebe o addon de MODO LISTA
  // (instrução para entregar todos os itens, nunca só "destaques").
  const baseSystem = sourceList
    ? TWEET_REEL_COPY_SYSTEM + TWEET_REEL_LIST_SYSTEM_ADDON
    : TWEET_REEL_COPY_SYSTEM;
  // M-201 — o bloco <anti_formula> entra no SYSTEM (não no user prompt): é
  // regra de estilo permanente, não dado do post. Vazio quando não há
  // histórico, então o prompt fica idêntico ao de antes.
  const formulaBlock = buildFormulaPromptBlock(input.recentCaptions ?? []);
  let system = formulaBlock
    ? `${baseSystem}

${formulaBlock}`
    : baseSystem;
  // M-234 — regra da primeira linha (o reparo determinístico fica no
  // composeTweetReelCaption). FIRST_LINE_GUARD=off = system de antes.
  if (firstLineGuardEnabled()) system = `${system}\n\n${FIRST_LINE_PROMPT_RULE}`;
  // M-227 — por último: a diretiva de CTA prevalece sobre a regra "pergunta OU
  // salvar" do system base.
  const diretiva = resolveTweetReelCtaDirective(input);
  if (diretiva) system = `${system}\n\n${diretiva}`;
  // Fase 14 (3b) — o gancho leigo da tela (só quando pedido): depois de tudo,
  // porque traz o formato novo da resposta.
  if (input.ganchoNaTela) {
    system = `${system}\n\n${ganchoNaTelaAddon(input.ganchoNaTela.maxPalavras)}`;
  }
  return system;
}

/**
 * Parse TOLERANTE + VALIDAÇÃO DETERMINÍSTICA (defesa dupla) da resposta do
 * modelo. PURA (testável sem rede). Retorna null pra QUALQUER coisa fora do
 * contrato:
 *   • JSON inválido / caption ausente/curta demais/longa demais;
 *   • violação DURA de slop na caption (CTA desonesta — link-na-bio/DM/oferta,
 *     URL inventada, clichê de IA, hedging temporal) via detectHardSlopInText;
 * Hashtags são toleradas ausentes ([] — a caption é o núcleo) e SEMPRE passam
 * por sanitizeHashtags (genéricas fora + teto de 5, M-233).
 *
 * M-188 — quando sourceList é fornecida, valida deterministicamente que os
 * nomes citados na caption EXISTEM na fonte (normalização de caixa/acento).
 * Nomes inventados pela IA são loggados e a validação falha → null. Isso
 * garante grounding mesmo que o modelo fabrique um projeto que não está na lista.
 *
 * Fase 14 (3b) — com `opcoes.ganchos`, lê também o campo `gancho` (lista ou
 * texto) em `ganchos`, sem validar: gancho ausente ou ilegível vira [] e NÃO
 * derruba a copy (a tela cai na frase da descoberta). Sem a opção, a resposta é
 * a de antes, sem a chave.
 */
export function parseTweetReelCopy(
  raw: string,
  sourceList?: SourceListResult,
  opcoes?: { ganchos?: boolean }
): TweetReelCopy | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\n?/, "")
    .replace(/\n?```$/, "");

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;

  // O IG mostra ** literalmente — limpa ANTES das guardas (mesma razão do
  // stripMarkdown na frase do buildTweetReelCaption).
  const caption =
    typeof obj.caption === "string" ? stripMarkdown(obj.caption).trim() : "";
  const maxCaptionChars = sourceList ? IG_CAPTION_LIMIT : MAX_CAPTION_CHARS;
  if (caption.length < MIN_CAPTION_CHARS || caption.length > maxCaptionChars) {
    return null;
  }

  // DEFESA DUPLA: o prompt proíbe, mas a trava determinística decide. Violação
  // dura → descarta a copy inteira (o caller cai na legenda determinística —
  // custo de falso-positivo é baixo e seguro).
  if (detectHardSlopInText(caption).length > 0) return null;

  // M-188 — TRAVA DE NOMES: quando a fonte é lista, verifica que os nomes
  // citados na caption EXISTEM na fonte original. A IA pode alucinar nomes de
  // projetos que não estão na lista — isso é a mesma família do bug
  // "iadescomplicada.com.br" (M-73/M-160): fabricação de referência externa.
  // Normaliza caixa e acentos antes de comparar (casar "Free-For-Dev" → "free-for-dev").
  if (sourceList && sourceList.items.length > 0) {
    const sourceNames = new Set(
      sourceList.items.map((item) => normalizeForNameCheck(item.name))
    );
    const invented = findInventedNames(caption, sourceNames);
    if (invented.length > 0) {
      console.warn(
        `[tweet-reel-copy] M-188 trava de nomes: modelo citou nome(s) não encontrado(s) na fonte: ${invented.join(", ")} — descartando copy (fallback pra legenda determinística)`
      );
      return null;
    }
  }

  const rawTags = Array.isArray(obj.hashtags)
    ? obj.hashtags
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
    : [];
  const { hashtags } = sanitizeHashtags(rawTags);

  if (opcoes?.ganchos) {
    const brutos = Array.isArray(obj.gancho) ? obj.gancho : [obj.gancho];
    const ganchos = brutos
      .filter((g): g is string => typeof g === "string")
      .map((g) => stripMarkdown(g).replace(/\s+/g, " ").trim())
      .filter((g) => g.length > 0 && g.length <= MAX_CHARS_DO_GANCHO)
      .slice(0, MAX_OPCOES_DE_GANCHO);
    return { caption, hashtags, ganchos };
  }
  return { caption, hashtags };
}

// ─── Auxiliares de validação de nomes (M-188) ────────────────────────────────

/**
 * M-188 — normaliza string para comparação de nomes:
 *   lower-case + remove acentos + colapsa espaços/hifens.
 * "Free-For-Dev" → "free for dev"; "awesome-selfhosted" → "awesome selfhosted".
 * Conservadora: só normaliza, nunca descarta nome válido por detalhe tipográfico.
 */
function normalizeForNameCheck(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // remove acentos
    .replace(/[-_]/g, " ")           // hifens/underscore → espaço
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * M-188 — extrai tokens candidatos a "nomes de projeto" de uma caption e
 * devolve os que NÃO existem na lista de nomes da fonte.
 *
 * Estratégia MUITO CONSERVADORA (evita falsos positivos):
 *   • Só examina tokens que contêm hífen OU underscore — padrão de slug de
 *     repos GitHub (ex.: "free-for-dev", "public-apis", "awesome-selfhosted").
 *     Palavras comuns em português (ferramentas, gratuitas, repos) NÃO têm
 *     hífen e portanto NÃO são candidatos.
 *   • Um token é "inventado" SE e SOMENTE SE NÃO pode ser encontrado
 *     (normalizado) na lista da fonte como substring nem a lista como
 *     substring do token.
 *   • Se não há candidatos → sem violação (não bloqueia caption sem slugs).
 *   • Palavras-cola seguras (preposições/artigos solo): "de", "da", "do",
 *     "para", "em" não aparecem como slugs isolados (têm menos de 4 chars
 *     com hífen nos dois lados, já coberto pelo mínimo de 4 chars no regex).
 *
 * Esta função é PURA e NUNCA lança.
 */
function findInventedNames(caption: string, sourceNames: Set<string>): string[] {
  // Extrai APENAS tokens que contêm pelo menos um hífen ou underscore
  // (formato slug de repositório: "free-for-dev", "public-apis")
  const slugTokens =
    caption.match(/\b[a-z0-9][a-z0-9]*[-_][a-z0-9][-a-z0-9_]*\b/gi) ?? [];

  // Índice invertido: para cada nome da fonte, as suas partes "palavras" (tokens
  // separados por espaço após normalização). Permite casar "free for dev" com
  // "free-for-dev" sem deixar "awesome" sozinho casar com "awesome-fake-tools".
  // A comparação é BIDIRECIONAL mas EXATA: token normalizado ↔ nome normalizado.
  const sourceNamesArr = [...sourceNames];

  const invented: string[] = [];
  for (const token of slugTokens) {
    const norm = normalizeForNameCheck(token);
    // MATCH EXATO (após normalização): "free for dev" == "free for dev"
    // OU o nome da fonte é prefixo/sufixo exato do token normalizado (para
    // permitir variações menores como "anthropics/skills" → "anthropics skills").
    // NÃO usa substring genérica: "awesome" NÃO casa "awesome fake tools".
    const foundInSource = sourceNamesArr.some((sourceName) => {
      if (sourceName === norm) return true;
      // Permite que o nome da fonte seja mais longo e contenha o token como
      // parte inteira (ex.: token "public-apis" == "public apis" está em
      // "public apis" — match exato já cobre)
      // Permite que o token seja mais específico e contenha o nome da fonte
      // como prefixo de palavra: "awesome-selfhosted" normalizado é
      // "awesome selfhosted" e "awesome selfhosted" está em sourceNames → exato.
      // O único caso onde norm.includes(sourceName) faz sentido SEGURO é quando
      // sourceName tem pelo menos metade dos caracteres de norm (evita "awesome"
      // casando "awesome-fake-tools").
      if (norm.includes(sourceName) && sourceName.length >= norm.length * 0.7) {
        return true;
      }
      if (sourceName.includes(norm) && norm.length >= sourceName.length * 0.7) {
        return true;
      }
      return false;
    });
    if (!foundInSource) {
      invented.push(token);
    }
  }
  return invented;
}

/**
 * Gera a copy específica da notícia em UMA chamada Gemini (withModelFallback —
 * free tier resiliente: 429 → backoff + flash-lite). NUNCA lança: qualquer
 * falha/indisponibilidade → null e o caller usa a legenda determinística atual
 * (buildTweetReelCaption) — a montagem jamais trava por causa da copy.
 *
 * M-188 — quando a fonte é lista enumerada, detectSourceList é executado aqui
 * (antes da chamada Gemini) e:
 *   1. O system prompt recebe o addon de MODO LISTA;
 *   2. O prompt do usuário recebe os itens extraídos (formatSourceListForPrompt);
 *   3. parseTweetReelCopy recebe o sourceList para validar nomes deterministicamente.
 *
 * Fase 14 (2a) — casca de compatibilidade: a geração mora em
 * generateTweetReelCopyDetailed, que também diz POR QUE a copy não saiu. Aqui
 * o contrato de sempre: a copy ou null.
 */
export async function generateTweetReelCopy(
  input: TweetReelCopyInput
): Promise<TweetReelCopy | null> {
  return (await generateTweetReelCopyDetailed(input)).copy;
}

/**
 * Fase 14 (2a) — a mesma geração, devolvendo o MOTIVO quando a copy não sai
 * ("erro-api" | "fora-do-contrato" — ver TweetReelCopyFailure). NUNCA lança.
 *
 * A chamada ao modelo tolera sobrecarga (503): de 24/11 a 01/12/2026 a legenda
 * do post caiu na determinística em 6 de 13 montagens porque o
 * gemini-2.5-flash respondeu "This model is currently overloaded" — só o 429
 * tinha espera e modelo reserva.
 */
export async function generateTweetReelCopyDetailed(
  input: TweetReelCopyInput
): Promise<TweetReelCopyOutcome> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn(
      "[tweet-reel-copy] GEMINI_API_KEY ausente — legenda específica indisponível"
    );
    return { copy: null, motivo: "erro-api", detalhe: "GEMINI_API_KEY ausente" };
  }
  // Sem o texto do tweet não há fato pra ancorar (grounding duro) — a legenda
  // específica não faz sentido; o caller segue com a determinística.
  if (!(input.tweetText ?? "").trim()) {
    return {
      copy: null,
      motivo: "fora-do-contrato",
      detalhe: "sem texto do tweet (nada para ancorar)",
    };
  }

  // M-188 — detecta se a fonte é uma lista enumerada ANTES de chamar o modelo.
  // null → comportamento exatamente igual ao anterior (fonte não é lista).
  const sourceList = detectSourceList(input.tweetText);
  if (sourceList) {
    console.info(
      `[tweet-reel-copy] M-188 modo lista: ${sourceList.announcedCount} anunciados, ` +
        `${sourceList.items.length} extraídos — (${sourceList.items.map((i) => i.name).join(", ")})`
    );
  }

  const recentes = input.recentCaptions ?? [];
  const systemInstruction = buildTweetReelSystemInstruction(input, sourceList);

  // Fase 14 (2a) — até o modelo responder, o que falhar é a API; depois, é a
  // resposta que não serve.
  let motivoSeFalhar: TweetReelCopyFailure = "erro-api";
  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const result = await withModelFallback((modelName) =>
      genAI
        .getGenerativeModel({
          model: modelName,
          systemInstruction,
          generationConfig: {
            responseMimeType: "application/json",
            temperature: COPY_TEMPERATURE,
          },
        })
        // M-188 — passa sourceList para o prompt injetar os itens extraídos
        .generateContent(buildTweetReelCopyPrompt(input, sourceList ?? undefined)),
      undefined, // modelo primário padrão (GEMINI_MODEL)
      undefined, // reserva padrão (GEMINI_FALLBACK_MODEL)
      // Fase 14 (2a) — tolera 503/sobrecarga: reserva na hora e, se os dois
      // modelos recusarem, espera 15 s e 45 s antes de desistir.
      { overload: true }
    );
    motivoSeFalhar = "fora-do-contrato";
    // M-188 — passa sourceList para validar nomes deterministicamente no parse
    // Fase 14 (3b) — e lê o gancho da tela quando ele foi pedido.
    const copy = parseTweetReelCopy(
      result.response.text(),
      sourceList ?? undefined,
      input.ganchoNaTela ? { ganchos: true } : undefined
    );
    if (!copy) {
      console.warn(
        "[tweet-reel-copy] resposta fora do contrato/slop — fallback pra legenda determinística"
      );
      return {
        copy: null,
        motivo: "fora-do-contrato",
        detalhe: "resposta fora do contrato ou com slop",
      };
    }

    // M-201 — a instrução PEDE, a trava CONFERE. Prompt sozinho é sugestão: o
    // modelo obedece na maioria das vezes e reincide justamente quando o
    // assunto puxa a fórmula. Aqui a violação NÃO derruba a copy (a legenda
    // pode estar boa e o slot não pode furar por questão de estilo) — vira
    // log, que é o que permite medir se a régua está pegando.
    const violacoes = detectFormulaRepetition(copy.caption, recentes);
    if (violacoes.length > 0) {
      console.warn(
        `[tweet-reel-copy] M-201 fórmula repetida: ${violacoes
          .map((v) => v.detalhe)
          .join("; ")}`
      );
    }
    // M-234 — mede a 1ª linha (log; o estouro de tamanho é reparado depois,
    // no composeTweetReelCaption — os outros problemas só são medidos).
    if (firstLineGuardEnabled()) {
      const problema = firstLineIssue(copy.caption);
      if (problema) {
        console.warn(
          `[tweet-reel-copy] M-234 primeira linha: ${problema.kind} (${problema.length} chars)`
        );
      }
    }
    // M-227 — mede o tipo de fecho que saiu (é o que mostra se a diretiva pega).
    if (ctaCommentModeEnabled()) {
      console.info(`[tweet-reel-copy] M-227 cta=${classifyCta(copy.caption)}`);
    }
    return { copy, motivo: null };
  } catch (err) {
    const mensagem = err instanceof Error ? err.message : String(err);
    console.warn(
      `[tweet-reel-copy] geração falhou (fallback pra legenda determinística): ${mensagem}`
    );
    return {
      copy: null,
      motivo: motivoSeFalhar,
      // A mensagem do SDK já traz o modelo da última tentativa (na URL).
      detalhe: mensagem.slice(0, 300),
    };
  }
}
