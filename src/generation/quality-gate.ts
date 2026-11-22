// src/generation/quality-gate.ts
//
// QUALITY GATE — o "editor-chefe" do modo autopilot 'gate'.
//
// Avalia o conteúdo GERADO (antes de entrar na fila) com nota 0-100.
// Nota >= QUALITY_GATE_THRESHOLD → a publicação entra como 'approved'
// (publica sozinha); abaixo → 'pending' (revisão humana).
//
// FILOSOFIA DE FALHA: em QUALQUER erro (API, JSON inválido, quota) retorna
// null e o chamador usa o caminho SEGURO ('pending'). O gate nunca aprova
// por acidente nem derruba o enqueue.
import { GoogleGenerativeAI } from "@google/generative-ai";
// M-136 — módulo-FOLHA (não importa nada do projeto): usar o fallback daqui
// não cria ciclo com gemini-client (que importa scoreContentQuality daqui).
import { withModelFallback, judgeGenerationConfig } from "./model-fallback.js";
import type { GeneratedContent } from "../schemas/generated-content.js";
import {
  selectLensesForPost,
  buildLensCritiqueBlock,
  lensesEnabled,
  type LensId,
} from "./expert-lenses.js";
// M-227 — flag do modo "CTA de comentário" lida direto do env.ts (NÃO de
// formula-guard: formula-guard → anti-slop-guard → quality-gate faria ciclo).
import { ctaCommentModeEnabled } from "./formula-guard.js";

/** Veredito do gate. */
export interface QualityVerdict {
  /** Nota 0-100 (clampada). */
  score: number;
  /** Resumo curto da avaliação (1-2 frases, PT-BR) — vai pro dashboard/relatório. */
  notes: string;
}

/** Nota mínima para auto-aprovação no modo 'gate'. Override via env.
 *  M-135 (review) — parse guardado: um typo no env ("75%") virava NaN e, com o
 *  porteiro universal, `score >= NaN` (sempre false) transformaria o piloto
 *  automático inteiro em fila manual sem nenhum log apontando a causa. */
const rawThreshold = Number(process.env.QUALITY_GATE_THRESHOLD ?? "75");
export const QUALITY_GATE_THRESHOLD = Number.isFinite(rawThreshold)
  ? rawThreshold
  : 75;

const GATE_MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

/**
 * Prompt do avaliador. Critérios espelham o quality bar da geração, com viés
 * de CRESCIMENTO (hook que para o scroll, especificidade, anti-slop, voz
 * humana, CTA de save/share/comment/follow) — pontuados. O `notes` é
 * ACIONÁVEL: vira a crítica que orienta a reescrita do refino (M-42).
 * Temperatura 0 no chamador para máxima consistência entre execuções.
 */
export function buildQualityGatePrompt(
  content: GeneratedContent,
  niche: string,
  activeLenses: LensId[] = []
): string {
  const body =
    content.format === "carousel"
      ? `SLIDES:\n${(content.slides ?? []).map((s, i) => `${i + 1}. ${s}`).join("\n")}`
      : content.format === "text"
        ? `TEXTO:\n${content.caption}`
        : `SCRIPT/TEXTO PRINCIPAL:\n${content.script ?? "(vazio)"}`;

  // M-46 — Conselho de Especialistas: as checagens das lentes do formato entram
  // aqui; a fraqueza mais grave que elas apontarem (e o conserto) deve cair no
  // `notes`, que é o que orienta a reescrita do refino (M-42).
  const lensChecks = buildLensCritiqueBlock(activeLenses);
  const lensSection = lensChecks
    ? `\n\nCONSELHO DE ESPECIALISTAS — avalie TAMBÉM por estas lentes. Identifique a ÚNICA fraqueza mais grave dentre TODAS as lentes (com o conserto concreto) e coloque-a no "notes" — NÃO liste várias, escolha só a pior (é ela que vira a instrução de reescrita):\n${lensChecks}\n`
    : "";

  // M-54 — CHECKLIST DA DOUTRINA @odanilogato: só para reel/video. Reprova
  // (baixa a nota) se faltar qualquer item; a falha mais grave vai pro `notes`
  // e alimenta o refino M-42. Para outros formatos, fica vazio.
  const reelSection =
    content.format === "video"
      ? `\n\nCHECKLIST DA DOUTRINA (REEL — penalize a nota por CADA item que faltar; coloque o pior no "notes"):\n` +
        `- HOOK: há uma frase-âncora forte (promessa/choque/pergunta) nos 3 primeiros segundos?\n` +
        `- LEGENDA: o roteiro é falado o vídeo TODO (sem trechos mudos longos)?\n` +
        `- CORPO: empilha PELO MENOS 5 itens/ideias com prova (número, ferramenta, passo)?\n` +
        `- COESÃO: é UM vídeo só (HOOK → BODY → CTA), com as falas EMENDANDO uma na outra (transições naturais), e NÃO uma colagem de posts soltos?\n` +
        `- CORPO SEM CTA: o meio é PURO VALOR — penalize se houver QUALQUER follow ("me segue"), CTA ou comando de interação ("salva"/"comenta"/"pausa e anota") fora da chamada final.\n` +
        `- CTA FINAL: a ÚNICA CTA aparece só no fim e fecha com seguir + (se há ferramentas/recursos com links REAIS) "os links estão na legenda", senão engajamento puro? Reprove se prometer "link na bio"/"no perfil" ou envio por DM/comentário. ATENÇÃO (M-141): UMA frase curta DEPOIS da CTA que ecoa a promessa de abertura é o LOOP ENDING legítimo (induz re-watch) — NÃO conta como segunda CTA nem quebra a coesão; penalize apenas se ela contiver novo pedido de ação.\n` +
        `- DURAÇÃO (M-141, medido em ~800 shorts): o roteiro rende 35-60s falados DENSOS? Acima de 60s rende METADE da distribuição — penalize roteiro longo/enchido; densidade > duração.\n` +
        `- NEWSJACKING: está ancorado em algo novo/atual (lançamento, notícia, tendência)?\n`
      : "";

  // M-135 (review) — o juiz virou o PORTEIRO UNIVERSAL do texto do Threads,
  // mas a rubrica era calibrada pro Instagram: exigia CTA DIRETIVA (15 pts)
  // enquanto o contrato do texto nativo do Threads é NO MÁXIMO um convite leve
  // e opcional (buildThreadsTextUserPrompt) — post afiado SEM CTA é legítimo.
  // Sem o ajuste, o porteiro reprovaria posts corretos em série (cada falsa
  // reprovação = +2 chamadas de auto-conserto na cota). Demais formatos: byte
  // a byte o prompt de sempre.
  const isThreadsText = content.format === "text";
  const target = isThreadsText
    ? "post de TEXTO NATIVO do Threads (text-first, opinião que gera debate)"
    : "post de Instagram";
  // M-227 — com CTA_COMMENT_MODE, o juiz para de premiar "salva esse post"
  // como CTA preferencial e passa a premiar pergunta FECHADA de baixo atrito
  // (pergunta aberta "o que você acha?" pontua menos). Flag desligada = frase
  // M-186 de sempre, byte a byte.
  const ctaPreferenceRule = ctaCommentModeEnabled()
    ? `A CTA PREFERENCIAL é uma PERGUNTA FECHADA de baixo atrito (M-227: comentário é o sinal mais fraco do perfil) — o leitor responde em UMA palavra, escolhendo A ou B, ou com um número, ancorada no fato do post; pergunta aberta que pede opinião ("o que você acha?", "qual sua opinião?") pontua MENOS que uma fechada, e "salva esse post" NÃO é mais a CTA preferencial (só pontua cheio em material de consulta). `
    : `A CTA PREFERENCIAL é "salva esse post" (M-186: 45% dos posts de alta performance usam esta CTA; salvamento = sinal de valor alto pro algoritmo). `;
  const ctaCriterion = isThreadsText
    ? `5. FECHO DE ENGAJAMENTO (0-15): no Threads o contrato é NO MÁXIMO UM convite LEVE de engajamento, e SÓ quando couber natural (pergunta que faz o leitor escolher lado — 'concorda?', 'qual lado você tá?'). Um take afiado SEM CTA nenhuma é LEGÍTIMO e pontua alto (12-15) quando o próprio take provoca resposta; pergunta natural que divide a sala = 15; CTA diretiva de Instagram ('salva esse post', 'compartilha com alguém') soa deslocada no Threads = nota baixa; empilhar convites = nota baixa.`
    : `5. COMPARTILHABILIDADE + CTA (0-15) [M-141 — sends por DM pesam 3-5x um like no ranking]: o post tem PELO MENOS UM elemento "mandável pra um amigo" (utilidade salvável, número chocante, prova visual)? ${ctaPreferenceRule}AUSÊNCIA DE CTA EXPLÍCITA é aceitável (pontua 10-12) quando o conteúdo em si é auto-suficiente — um reel de notícia impactante ou um fato surpreendente geram reação sem precisar pedir (M-186: 33% dos posts manuais de alto engajamento não têm CTA). Penalize nota baixa APENAS quando o post nem tem elemento mandável NEM CTA — não quando tem um dos dois. Incentivo vago = nota baixa; virar pitch de venda (sem ser post de fundo de funil) PERDE pontos.`;

  return `Você é um EDITOR-CHEFE rigoroso de uma agência premium de social media, obcecado por CRESCIMENTO de audiência (alcance vem de salvamentos, compartilhamentos e comentários — não de venda). Avalie o ${target} abaixo (nicho: ${niche}) e atribua uma NOTA DE 0 A 100, somando os critérios:

1. HOOK (0-30): a primeira linha/slide para o scroll? Aplique o TESTE DO HOOK — precisa acertar pelo menos 2 de 4: (a) número como FATO (preço, dado medido, data — M-226: contagem de listicle como "5 ferramentas"/"3 dicas" NÃO conta e gancho de listicle é nota baixa), (b) coisa concreta nomeada (ferramenta, app, lugar, pessoa, marca), (c) tensão/curiosidade real que puxa a próxima linha, (d) detalhe tão específico do nicho que não serviria em outro. Acertou 0 ou 1, ou é anúncio genérico de tópico = nota baixa.
2. ESPECIFICIDADE (0-20): tem ao menos UM artefato concreto (número real, ferramenta/exemplo nomeado, passo preciso)? Conselho genérico que serviria em qualquer nicho = nota baixa.
3. ANTI-SLOP (0-15): livre de clichês de IA ("desbloqueie", "eleve", "no mundo de hoje", "mergulhe")? Cada clichê derruba pontos.
4. VOZ HUMANA (0-20): soa como uma pessoa falando (frases curtas, ritmo, "você")? Tom de panfleto corporativo = nota baixa.
${ctaCriterion}

REGRA-TETO DE ATUALIDADE (M-118 — aplica DEPOIS da soma): se o post (a) apresenta um produto/modelo/evento como novidade ou assunto do momento ("todo mundo falando", "acabou de sair", "está bombando") de um jeito que soa datado/requentado, OU (b) demonstra INCERTEZA sobre o estado de um evento real ("pode ter acabado", "dependendo da fase", "se ainda estiver rolando"), a nota final NÃO PODE passar de 55 — e o "notes" deve mandar remover a referência datada/incerta. Conteúdo requentado como novidade vira chacota nos comentários e destrói a credibilidade da conta. ATENÇÃO: post deliberadamente EVERGREEN (técnica, opinião, hábito — sem referência a evento nem claim de novidade) é LEGÍTIMO e NÃO aciona este teto; o teto pune quem TENTA soar atual e falha.

REGRA-TETO DE COMPLETUDE (M-125 — aplica DEPOIS da soma): se o post PROMETE uma técnica, truque, método ou ganho específico e NÃO ENTREGA O COMO CONCRETO no MESMO post (a ferramenta + a ação passo-a-passo mínima, ex.: "abre o Gemini → anexa o PDF → pede 'resuma em 10 pontos'"), a nota final NÃO PODE passar de 50 — e o "notes" deve mandar entregar o passo-a-passo do que foi prometido DENTRO do próprio post (ou encolher a promessa até caber na entrega). Caso real publicado: legenda prometia "um truque com o Gemini que extrai o essencial de qualquer PDF em segundos" e NUNCA dizia o truque — tease sem entrega treina o seguidor a ignorar a conta. Vale para TODOS os formatos: avalie legenda, slides E roteiro juntos (a entrega pode estar em qualquer um deles — só é violação quando NÃO está em nenhum).

REGRA-TETO DE CTA ÚNICA (M-125 — aplica DEPOIS da soma): se o post EMPILHA 2 ou mais CTAs distintas (ex.: pergunta de comentário + "me segue" + "salva esse post"), a nota final NÃO PODE passar de 65 — e o "notes" deve mandar escolher UMA ÚNICA ação (comentar OU seguir OU salvar OU compartilhar) e cortar as demais. Caso real publicado: post fechava com "comenta aqui!" E "me segue pra mais" empilhados — CTA dupla divide a atenção e mata as duas ações. ATENÇÃO: uma pergunta de engajamento seguida de pedido de follow/save CONTA como empilhamento; já a CTA final única de reel ("me segue" + "os links estão na legenda") é UMA CTA só e NÃO aciona este teto.

CONTEÚDO A AVALIAR:
FORMATO: ${content.format}
${body}

LEGENDA:
${content.caption}

HASHTAGS: ${(content.hashtags ?? []).join(" ")}
${lensSection}${reelSection}
Responda APENAS com JSON válido (sem markdown):
{"score": <0-100>, "notes": "<1-2 frases em pt-BR ACIONÁVEIS: aponte a MAIOR fraqueza e o conserto concreto (ex.: 'hook fraco — abra com um fato concreto (preço, dado, data)'; 'sem artefato — cite a ferramenta'). Este texto vira a instrução de reescrita, então diga O QUE mudar, não só a nota.>"}`;
}

/**
 * INTEGRIDADE DA CTA — verificação PROGRAMÁTICA (não depende da IA) de promessas
 * proibidas na CTA/legenda. Mantém o padrão das demais funções puras e testáveis
 * deste arquivo (sem rede). Detecta DUAS classes de promessa desonesta:
 *
 *  1. "LINK NA BIO" — prometer link na bio/perfil. A conta NÃO controla a bio,
 *     então é promessa desonesta. O caminho honesto é "os links estão na legenda".
 *  2. ENTREGA POR DM/COMENTÁRIO — prometer enviar material (guia/PDF/link/lista/
 *     planilha/ebook/template/arquivo) por DM ou comentário. A conta não entrega
 *     automático (regressão da regra já existente).
 *
 * Regex em PT tolerante a acentos e variações ("bio", "biografia", "perfil",
 * "no direct", "te mando no dm", "comenta que eu envio"...). Varre legenda +
 * slides/script + hookFrase. Retorna a lista de violações (vazia = limpo).
 */
export type CtaViolation =
  | "link-na-bio"
  | "entrega-dm-comentario"
  | "oferta-inexistente"
  | "url-inventada";

/**
 * M-93 — URL/domínio inventado no conteúdo gerado pela IA. A IA NUNCA deve
 * escrever URL/site no conteúdo — os links REAIS são anexados pelo SISTEMA
 * (buildTrackedLink) na legenda, separadamente. Logo qualquer URL/domínio no
 * texto da IA é INVENTADO (ex.: "iadescomplicada.com.br/materiais" — site que
 * não existe; queixa do fundador). Casa http(s)://, www. e domínio.tld(/path)
 * com TLDs comuns. Avaliado ANTES do append do link real (no generatedContent).
 */
const INVENTED_URL_RE =
  /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9][a-z0-9-]+\.(?:com|com\.br|net|org|io|ai|co|app|me|dev|xyz|site|online|store|tech|link|page|gg|tv|info|pro)\b(?:\/\S*)?/i;

/** Junta todo o texto avaliável do conteúdo (legenda + corpo + hook). */
function collectContentText(content: GeneratedContent): string {
  const parts: string[] = [content.caption ?? ""];
  if (content.format === "carousel") {
    parts.push(...(content.slides ?? []));
  } else if (content.format === "image" || content.format === "video") {
    parts.push(content.script ?? "");
    if (content.format === "video" && content.hookFrase) {
      parts.push(content.hookFrase);
    }
  }
  // text (Threads): só a caption (já incluída acima) — sem script/slides.
  return parts.join("\n").toLowerCase();
}

/** Promete link/conteúdo "na bio" / "no perfil" / "tá na bio". */
const BIO_PROMISE_RE =
  /\b(?:link|links|conte[úu]do|material|tudo|cupom|c[óo]digo)?\s*(?:est[áa]o?|t[áa]|fica|estar[áa])?\s*(?:na|no)\s+(?:(?:meu|minha|seu|sua)\s+)?(?:bio|biografia|perfil)\b|\blink\s+(?:na|no|da|do)\s+(?:(?:meu|minha|seu|sua)\s+)?(?:bio|biografia|perfil)\b|\b(?:na|no)\s+(?:minha\s+)?(?:bio|biografia)\b|\bperfil\s+acima\b/i;

/**
 * Promete ENVIAR material por DM/comentário ("comenta X que eu mando", "te mando
 * no direct", "manda no dm", "deixa nos comentários que envio"...).
 */
const DM_DELIVERY_RE =
  /\b(?:te\s+)?(?:mando|envio|mandar|enviar|mando-te|envio-te|libero)\b[^.\n]*\b(?:no\s+)?(?:direct|dm|coment[áa]rios?|priv|pv)\b|\b(?:no|pelo|via)\s+(?:direct|dm|priv|pv)\b|\bmanda(?:r)?\s+(?:no|um)?\s*(?:direct|dm)\b|\b(?:coment[ae]|escreve|escreva|responde|responda|manda|diga|fala)\b[^.\n]*\bcoment[áa]rios?\b[^.\n]*\b(?:mando|envio|libero|te\s+mando|te\s+envio)\b|\b(?:coment[ae]|escreve|escreva|responde|responda|manda|diga|fala)\b[^.\n]*\b(?:que|e)\b[^.\n]*\b(?:mando|envio|libero|te\s+mando|te\s+envio)\b[^.\n]*\b(?:direct|dm|material|pdf|ebook|arquivo|link|priv|pv)\b|\bdeixa\b[^.\n]*\bcoment[áa]rios?\b[^.\n]*\b(?:mando|envio|libero)\b/i;

/**
 * OFERTA INEXISTENTE — promete um MATERIAL/DELIVERABLE que a conta NÃO tem
 * (guia, e-book, PDF, planilha, checklist, template, aula, curso, kit, material...).
 * A conta não entrega NADA automático, então QUALQUER oferta desse tipo é promessa
 * FALSA (regra cta-honestidade do fundador). Cobre a FAMÍLIA de iscas:
 *   - verbo de oferta/criação + deliverable: "baixe o guia", "PREPAREI um material",
 *     "criei um e-book", "montei um kit" (M-71 só pegava "baixe" → buraco real).
 *   - deliverable + isca: "material gratuito", "guias ... prompts PRONTOS".
 *   - isca + deliverable: "grátis ... guia".
 *   - entrega futura recorrente: "os próximos guias/materiais".
 * NÃO casa "baixe o app/ferramenta X" (apps REAIS não estão na lista de deliverables).
 */
const DELIVERABLE =
  "guias?|e-?books?|pdfs?|planilhas?|checklists?|templates?|apostilas?|infogr[áa]ficos?|cronogramas?|kits?|aulas?|mini-?cursos?|cursos?|treinamentos?|workbooks?|gui[ãa]o|materi(?:al|ais)|pacote\\s+de\\s+prompts?|lista\\s+completa";
// inclui formas PROGRESSIVAS ("tô criando", "montando", "preparando") — a IA
// usava o gerúndio pra escapar do tempo presente ("criei/criar") da denylist.
const OFFER_MAKER =
  "baix\\w+|garant\\w+|assegur\\w+|receb\\w+|peg\\w+|adquir\\w+|resgat\\w+|disponibiliz\\w+|prepar\\w+|cri(?:ei|amos|ar|ando)|mont(?:ei|amos|ar|ando)|fiz|fizemos|fazendo|desenvolv\\w+|reuni|separ(?:ei|amos|ar|ando)|organiz\\w+|liber(?:ei|amos|ar|ando|o)|fa[çc]a\\s+o\\s+download";
const FREE_READY = "gratuit\\w+|gr[áa]tis|pront[oa]s?|exclusiv\\w+|complet[oa]s?";
// Onde a "isca" supostamente é entregue — deliverable + isto = entrega fabricada.
const DELIVERY_LOC = "link|descri[çc][ãa]o|legenda|baix\\w+|download";
// TEASE FUTURO — promete um deliverable que "vem aí" / "em breve" (queixa real
// do fundador: "tô criando um guia... em breve você vai ter acesso"). É promessa
// FALSA igual (a conta não tem o material nem mecanismo de entrega).
const FUTURE_TEASE =
  "em\\s+breve|logo\\s+(?:mais|logo)|fica\\s+de\\s+olho|nos?\\s+pr[óo]ximos?\\s+posts?|vem\\s+a[íi]|t[áa]\\s+vindo|tá\\s+chegando|aguard\\w+|em\\s+breve\\s+dispon[íi]vel";
// só verbos de DOWNLOAD/ACESSO (NÃO "vai ter/terá" genérico — senão "em breve a
// IA vai ter mais recursos" viraria falso-positivo). "acess\w+" cobre "acesso".
const ACCESS_VERB =
  "acess\\w+|baix\\w+|receb\\w+|dispon[íi]ve(?:l|is)|liber\\w+|ter\\s+acesso|download";

const FABRICATED_OFFER_RES: RegExp[] = [
  new RegExp(`\\b(?:${OFFER_MAKER})\\b[^.\\n]{0,40}\\b(?:${DELIVERABLE})\\b`, "i"),
  new RegExp(`\\b(?:${DELIVERABLE})\\b[^.\\n]{0,25}\\b(?:${FREE_READY})\\b`, "i"),
  new RegExp(`\\b(?:${FREE_READY})\\b[^.\\n]{0,15}\\b(?:${DELIVERABLE})\\b`, "i"),
  new RegExp(`\\bpr[óo]ximos?\\s+(?:${DELIVERABLE})\\b`, "i"),
  new RegExp(`\\b(?:${DELIVERABLE})\\b[^.\\n]{0,30}\\b(?:${DELIVERY_LOC})\\b`, "i"),
  // deliverable + tease futura ("guia ... em breve", "material ... fica de olho")
  new RegExp(`\\b(?:${DELIVERABLE})\\b[^.\\n]{0,80}\\b(?:${FUTURE_TEASE})\\b`, "i"),
  // tease futura + verbo de acesso ("em breve você vai ter acesso", "fica de olho ... baixar")
  new RegExp(`\\b(?:${FUTURE_TEASE})\\b[^.\\n]{0,60}\\b(?:${ACCESS_VERB})\\b`, "i"),
];

function isFabricatedOffer(text: string): boolean {
  return FABRICATED_OFFER_RES.some((re) => re.test(text));
}

/**
 * Verificação PURA de integridade da CTA em TEXTO LIVRE (testável sem rede).
 * Reusada pelo anti-slop-guard (M-70) para caminhos que não têm GeneratedContent
 * (ex.: respostas a comentários, texto solto). Retorna as classes encontradas.
 */
export function detectCtaViolationsInText(text: string): CtaViolation[] {
  const violations: CtaViolation[] = [];
  if (BIO_PROMISE_RE.test(text)) violations.push("link-na-bio");
  if (DM_DELIVERY_RE.test(text)) violations.push("entrega-dm-comentario");
  if (isFabricatedOffer(text)) violations.push("oferta-inexistente");
  if (INVENTED_URL_RE.test(text)) violations.push("url-inventada");
  return violations;
}

/**
 * Verificação PURA de integridade da CTA (testável sem rede). Retorna as classes
 * de promessa proibida encontradas no conteúdo.
 */
export function detectCtaViolations(content: GeneratedContent): CtaViolation[] {
  return detectCtaViolationsInText(collectContentText(content));
}

/** Mensagem ACIONÁVEL (vira a crítica do refino M-42) por classe de violação. */
const VIOLATION_NOTE: Record<CtaViolation, string> = {
  "link-na-bio":
    'CTA proibida: promete "link na bio/perfil" (a conta NÃO controla a bio). Troque por "os links estão na legenda" e LISTE os links reais na legenda — ou, se não houver links, CTA puro de engajamento (seguir/salvar/comentar).',
  "entrega-dm-comentario":
    "CTA proibida: promete enviar material por DM/comentário (a conta não entrega automático). Troque por CTA puro de engajamento (seguir/salvar/comentar) sem prometer envio.",
  "oferta-inexistente":
    'CTA proibida: promete um material que NÃO existe (guia/e-book/PDF/planilha/checklist/aula para baixar). A conta não tem esse deliverable nem entrega automática — é promessa FALSA. Remova a oferta e troque por CTA puro de engajamento (salvar/compartilhar/comentar/seguir).',
  "url-inventada":
    "PROIBIDO: o conteúdo contém uma URL/site (ex.: algumacoisa.com.br) — quase sempre INVENTADO (o site não existe). NUNCA escreva URLs, domínios ou endereços no conteúdo; a conta não tem site próprio e os links reais são adicionados pelo sistema. Remova qualquer URL/domínio e use CTA puro de engajamento.",
};

/** Veredito de reprovação programática por CTA desonesta (nota 0 + crítica). */
function rejectionVerdict(violations: CtaViolation[]): QualityVerdict {
  return {
    score: 0,
    notes: violations.map((v) => VIOLATION_NOTE[v]).join(" "),
  };
}

/**
 * Parse PURO e tolerante do veredito (testável sem rede).
 * Retorna null para qualquer payload fora do contrato.
 */
export function parseQualityVerdict(raw: string): QualityVerdict | null {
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

  if (parsed === null || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;

  const rawScore =
    typeof obj.score === "number"
      ? obj.score
      : typeof obj.score === "string"
        ? Number(obj.score)
        : NaN;
  if (!Number.isFinite(rawScore)) return null;

  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const notes = typeof obj.notes === "string" ? obj.notes.trim() : "";

  return { score, notes };
}

/**
 * Avalia o conteúdo via Gemini (temperatura 0). null = gate indisponível
 * (chamador DEVE cair para 'pending' — caminho seguro).
 */
export async function scoreContentQuality(
  content: GeneratedContent,
  niche: string
): Promise<QualityVerdict | null> {
  // INTEGRIDADE — checagem programática ANTES da IA: uma CTA/legenda que promete
  // "link na bio" ou entrega por DM/comentário é REPROVADA direto (nota 0 +
  // crítica acionável que orienta o refino M-42), sem gastar uma chamada ao
  // modelo nem depender de ele "perceber" a violação.
  const violations = detectCtaViolations(content);
  if (violations.length > 0) {
    console.warn(
      `[quality-gate] CTA reprovada por integridade: ${violations.join(", ")}`
    );
    return rejectionVerdict(violations);
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("[quality-gate] GEMINI_API_KEY ausente — gate indisponível");
    return null;
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);

    // M-46 — lentes relevantes ao formato (carrossel "fio" pesa storytelling).
    const lenses = lensesEnabled()
      ? selectLensesForPost(
          content.format,
          content.format === "carousel" ? content.template : undefined
        )
      : [];

    // M-136 — o JUIZ com a MESMA resiliência de quota do gerador (429 →
    // backoff + flash-lite). Provado em produção no 1º dia do porteiro M-135:
    // o gerador sobreviveu à saturação via fallback e o juiz morreu na
    // primeira chamada — todo post noturno passava sem nota (fail-open).
    const result = await withModelFallback(
      (modelName) =>
        genAI
          .getGenerativeModel({
            model: modelName,
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0, // avaliação consistente entre execuções
              ...judgeGenerationConfig(), // M-223 — juiz sem thinking (flag)
            },
          })
          .generateContent(buildQualityGatePrompt(content, niche, lenses)),
      GATE_MODEL
    );
    return parseQualityVerdict(result.response.text());
  } catch (err) {
    console.warn(
      `[quality-gate] avaliação falhou (caindo para revisão humana): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
