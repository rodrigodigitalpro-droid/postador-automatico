// src/generation/formula-guard.ts
//
// M-201 — MORTE À FÓRMULA: o post não pode ser previsível na ESTRUTURA.
//
// PEDIDO DO FUNDADOR (06/08/2026): ele pediu para integrar um "Humanizer" do
// GitHub que prometia deixar texto de IA indistinguível de humano. A auditoria
// mostrou que não servia — as ferramentas do gênero expandem contrações, somam
// transições acadêmicas, convertem para voz PASSIVA e trocam sinônimos, tudo
// em inglês. Isso deixa o texto MAIS formal, e o objetivo delas é enganar
// DETECTOR, que não é a mesma coisa que soar humano.
//
// Mas a percepção dele estava certa — só que a causa é outra. Medição das 47
// legendas dos últimos 20 dias:
//
//   CTA "o que você acha/achou...?"   10 de 47  (21%)
//   "prepare-se"                       5 (11%)
//   "o futuro"                         5 (11%)
//   "impressiona/impressionante"       5 (11%)
//   abertura "a galera..."             4x
//   abertura "todo mundo..."           3x
//
// E o dado que fecha o diagnóstico, cruzando com o M-186 (análise dos 42 posts
// MANUAIS de alto engajamento do próprio criador): **33% dos posts dele não
// têm CTA nenhuma**. O motor põe pergunta em praticamente todos.
//
// O que soa robótico NÃO é o vocabulário — é a previsibilidade estrutural.
// Todo post termina perguntando. Gente de verdade às vezes só afirma e sai.
//
// Este módulo é PURO: sem I/O, sem IA. Decisão de forma é determinística
// (mesma doutrina do M-185), e o custo recorrente segue R$ 0.
import { isClicheOpener } from "./anti-slop-guard.js";
// M-227 — os dois imports abaixo são folhas sem I/O (env.ts só lê process.env
// quando chamado; o strip é regex pura).
import { envFlag } from "../config/env.js";
import { stripSystemAppends } from "../publish/strip-system-appends.js";

/**
 * Proporção ALVO de posts SEM CTA, medida nos 42 posts manuais do criador
 * (M-186). Não é um número inventado: é o comportamento real dele.
 */
export const TARGET_NO_CTA_RATIO = 1 / 3;

/** Quantos posts recentes olhar para decidir. Alinhado ao RECENT_CONTENT_LIMIT. */
export const FORMULA_WINDOW = 10;

/**
 * Muletas de fórmula MEDIDAS nas legendas reais (percentuais acima). Não é
 * lista de palavra feia: cada uma apareceu em 9%+ dos posts, o que denuncia
 * gerador, não estilo.
 *
 * ATENÇÃO ao "prepare-se": ele JÁ estava em CLICHE_OPENERS do anti-slop, com
 * a regex `/\bprepare-?se\s+para\b/i` — que exige a palavra "para". As
 * legendas reais escrevem "Prepare-se: a nova atualização…" com DOIS PONTOS, e
 * passavam por baixo da trava. É o tipo de furo que só aparece medindo a
 * saída real em vez de reler a regra.
 */
export const FORMULA_CRUTCHES: Array<{ re: RegExp; nome: string }> = [
  { re: /\bprepare-?se\b/i, nome: "prepare-se" },
  { re: /\bo\s+futuro\s+(?:chegou|é\s+agora|começou)\b/i, nome: "o futuro chegou" },
  { re: /\bimpression(?:a|ante|ou)\b/i, nome: "impressionante" },
  { re: /\bvai\s+te\s+surpreender\b/i, nome: "vai te surpreender" },
  { re: /\bisso\s+muda\s+tudo\b/i, nome: "isso muda tudo" },
  { re: /\bnão\s+para\s+por\s+aí\b/i, nome: "não para por aí" },
];

/** PURA — a primeira frase da legenda (é ela que denuncia a fórmula). */
export function extractOpener(caption: string): string {
  const primeiraLinha = (caption || "").trim().split(/\n/)[0] ?? "";
  return primeiraLinha.split(/(?<=[.!?:])\s/)[0].trim();
}

/**
 * PURA — a CTA final: a última linha que faz PERGUNTA, ignorando os appends
 * determinísticos do motor (crédito da fonte, hashtags, link).
 *
 * Devolve null quando o post termina sem pergunta — que é justamente o caso
 * que queremos que volte a existir.
 */
export function extractCta(caption: string): string | null {
  const linhas = (caption || "")
    .split(/\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length > 0 &&
        !l.startsWith("#") &&
        !/^(?:🎥|💬|📸)/.test(l) &&
        !/^fonte\s+original:/i.test(l)
    );
  const ultima = linhas[linhas.length - 1] ?? "";
  return ultima.includes("?") ? ultima : null;
}

// ─── M-227 — CTA DE COMENTÁRIO DE BAIXO ATRITO ──────────────────────────────
//
// O sinal mais fraco do perfil é COMENTÁRIO (7 em 24 mil de alcance). A lane
// que publica de verdade (tweet-reel do radar) fechava com "pergunta OU
// salvar", e a pergunta saía aberta ("o que você acha?", 21% das legendas):
// pedir OPINIÃO custa esforço, e quase ninguém responde. Pergunta FECHADA —
// uma palavra, A ou B, um número — custa um toque no teclado.

/** Tipos de fecho medidos por classifyCta. */
export type CtaKind =
  | "none"
  | "closed_question"
  | "open_question"
  | "save_share"
  | "follow";

/**
 * M-227 — liga o modo "CTA de comentário": pergunta fechada vira a diretiva
 * padrão do tweet-reel e "salva esse post" deixa de ser a CTA preferencial no
 * prompt de geração e no juiz. Default ON desde 2026-11-22 (decisão do dono, para o
 * card final do M-237 aparecer); CTA_COMMENT_MODE=off volta ao de antes, byte a byte.
 */
export function ctaCommentModeEnabled(): boolean {
  return envFlag("CTA_COMMENT_MODE", true);
}

/**
 * M-227 — diretiva padrão de CTA no modo comentário. Ancorada no FATO do post
 * (a pergunta só funciona se o leitor souber responder sem pensar) e com a
 * proibição explícita da fórmula medida ("o que você acha?").
 */
export const CLOSED_QUESTION_CTA_DIRECTIVE =
  "CTA DE COMENTÁRIO (M-227 — prevalece sobre qualquer regra de CTA acima): " +
  "feche com UMA pergunta FECHADA de baixo atrito, que o leitor responde em " +
  "UMA palavra, escolhendo A ou B, ou com um NÚMERO — ancorada no fato " +
  "específico desta notícia (nomeie a ferramenta/novidade). Exemplos de " +
  "FORMA: 'Você pagaria por isso: sim ou não?', 'Claude ou ChatGPT pra " +
  "isso?', 'De 0 a 10, quanto isso muda teu trabalho?'. PROIBIDO: 'o que " +
  "você acha?', 'o que você pensa?', 'qual sua opinião?' e qualquer pergunta " +
  "que peça uma frase inteira. NÃO use 'salva esse post' como fecho e não " +
  "empilhe outro convite depois da pergunta.";

// Pergunta que pede OPINIÃO/relato (resposta é uma frase inteira).
const OPEN_QUESTION_RE =
  /\b(?:o\s+que\s+(?:voce|voces|vc|vcs|tu)?\s*(?:acha|achou|acham|pensa|pensam|faria|faz)|o\s+que\s+acha|como\s+(?:voce|vc|voces|tu)|por\s+que|porque\s+voce|qual\s+(?:a\s+)?(?:sua|tua)\s+opiniao|conta\s+(?:aqui|pra\s+gente|nos\s+comentarios)|me\s+conta)\b/;

// Pergunta que se responde em uma palavra, A ou B, ou um número.
const CLOSED_QUESTION_RE =
  /(?:\bou\b|\bsim\s+ou\s+nao\b|\bde\s+[01]\s+a\s+(?:5|10)\b|\bquant[oa]s?\b|\bqual\s+(?:dessas|desses|delas|deles|das\s+duas|dos\s+dois|lado|voce\s+escolhe|vc\s+escolhe)\b|^(?:e\s+)?(?:voce|vc|voces|tu)\s+(?:ja|usaria|usa|pagaria|faria|trocaria|testaria|confiaria|teria|deixaria|toparia|assinaria|instalaria|vai\s+testar|vai\s+usar)\b|^(?:concorda|faz\s+sentido|vale|valeria|seria|e\s+golpe|da\s+medo)\b)/;

// Comando de comentário com resposta de UMA palavra ("comenta SIM", "comenta EU QUERO").
const CLOSED_COMMENT_COMMAND_RE =
  /\bcomenta\s+(?:"[^"]{1,20}"|“[^”]{1,20}”|sim\b|nao\b|eu\s+quero\b|um\s+numero\b|[a-z]\b|[0-9]+\b)/;
const COMMENT_COMMAND_RE = /\b(?:comenta|comente|deixa\s+(?:aqui\s+)?nos\s+comentarios)\b/;
const SAVE_SHARE_RE =
  /\b(?:salva|salve|salvar|salvem|guarda\s+esse|compartilha|compartilhe|compartilhar|manda\s+(?:pra|para|esse|isso)|envia\s+(?:pra|para|esse)|marca\s+(?:alguem|um\s+amigo|uma\s+amiga|quem))\b/;
const FOLLOW_RE =
  /\b(?:me\s+segue|segue\s+(?:a|o|pra|para|aqui)|siga|seguir\s+(?:a|o)\s+(?:pagina|perfil)|se\s+inscreve|inscreva-?se|ativa\s+(?:o\s+)?sininho)\b/;

/** Normaliza pra regex de CTA: minúsculas, sem acento, espaços colapsados. */
function chaveDeCta(s: string): string {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A última linha "do autor" — mesma régua de appends do extractCta. */
function ultimaLinhaDoAutor(caption: string): string {
  const linhas = stripSystemAppends(caption || "")
    .split(/\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length > 0 &&
        !l.startsWith("#") &&
        !/^(?:🎥|💬|📸)/.test(l) &&
        !/^fonte\s+original:/i.test(l)
    );
  return linhas[linhas.length - 1] ?? "";
}

/**
 * PURA — M-227: que TIPO de fecho a legenda tem? Mede a ÚLTIMA linha do autor
 * (appends do motor ignorados). Pergunta é avaliada pela última frase
 * interrogativa; comando sem "?" cai em comentário/salvar/seguir; o resto é
 * 'none' (post que termina afirmando — legítimo, cota M-201).
 */
export function classifyCta(caption: string): CtaKind {
  const ultima = ultimaLinhaDoAutor(caption);
  if (!ultima) return "none";
  const n = chaveDeCta(ultima);

  // Só a frase FINAL decide: "A OpenAI liberou o Sora. Você vai testar?" é
  // pergunta; 'Quer o prompt? Comenta "EU QUERO".' é comando.
  const frases = ultima.split(/(?<=[.!?])\s+/).filter((f) => f.trim());
  const final = frases[frases.length - 1] ?? ultima;
  if (final.includes("?")) {
    const pergunta = chaveDeCta(final).replace(/^[^a-z0-9]+/, "");
    if (OPEN_QUESTION_RE.test(pergunta)) return "open_question";
    if (CLOSED_QUESTION_RE.test(pergunta)) return "closed_question";
    return "open_question";
  }
  if (CLOSED_COMMENT_COMMAND_RE.test(n)) return "closed_question";
  if (COMMENT_COMMAND_RE.test(n)) return "open_question";
  if (SAVE_SHARE_RE.test(n)) return "save_share";
  if (FOLLOW_RE.test(n)) return "follow";
  return "none";
}

/**
 * PURA — M-237: o texto EXATO da CTA fechada da legenda (a frase final da
 * última linha do autor), para o card final do tweet-reel repetir a MESMA
 * pergunta na tela. null quando o fecho não é pergunta/comando fechado —
 * pergunta aberta, salvar, seguir ou post sem CTA (cota M-201): sem pergunta
 * fácil na legenda, a tela também não pergunta.
 */
export function extractClosedCtaText(caption: string): string | null {
  if (classifyCta(caption) !== "closed_question") return null;
  const ultima = ultimaLinhaDoAutor(caption);
  const frases = ultima.split(/(?<=[.!?])\s+/).filter((f) => f.trim());
  const final = (frases[frases.length - 1] ?? ultima).trim();
  // Comando sem "?" ('Quer o prompt? Comenta "EU QUERO".') — a frase final
  // sozinha ("Comenta "EU QUERO".") perde o contexto; vale a linha inteira.
  const texto = final.includes("?") ? final : ultima.trim();
  return texto.length > 0 ? texto : null;
}

/** Normaliza para comparar fórmula (não conteúdo): minúsculas, sem acento. */
function chaveDeForma(s: string): string {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * As N primeiras palavras — é o que o olho reconhece como "de novo isso".
 * 3 palavras: "a galera ta" e "todo mundo acha" colidem; frases realmente
 * distintas não.
 */
function assinaturaDeAbertura(texto: string): string {
  return chaveDeForma(texto).split(" ").slice(0, 3).join(" ");
}

/**
 * PURA — este post DEVE sair sem CTA?
 *
 * Decidido pelo HISTÓRICO, não por sorteio nem por contador de slot. É a
 * lição do M-190: um índice propagado por N camadas chega errado (lá o
 * `slotIndex % 3` chegava sempre 0 e a cota nunca acontecia); histórico é
 * auto-corrigente — se a proporção derrapar, ela se conserta sozinha no post
 * seguinte, sem ninguém precisar lembrar de passar um parâmetro.
 */
export function shouldOmitCta(
  recentCaptions: readonly string[],
  targetRatio: number = TARGET_NO_CTA_RATIO
): boolean {
  const janela = recentCaptions.slice(0, FORMULA_WINDOW);
  // Sem histórico: mantém a CTA (conservador — não estreia mudando a voz).
  if (janela.length === 0) return false;
  const semCta = janela.filter((c) => extractCta(c) === null).length;
  return semCta / janela.length < targetRatio;
}

export interface FormulaViolation {
  tipo: "abertura-repetida" | "cta-repetida" | "muleta";
  detalhe: string;
}

/**
 * PURA — a legenda nova repete a FORMA das recentes?
 *
 * Compara estrutura, não assunto: dois posts sobre o mesmo tema com aberturas
 * diferentes passam; dois posts sobre temas distintos abrindo com "A galera
 * tá…" não. O anti-repetição de ASSUNTO é outro guarda (M-185).
 */
export function detectFormulaRepetition(
  caption: string,
  recentCaptions: readonly string[]
): FormulaViolation[] {
  const out: FormulaViolation[] = [];
  const texto = (caption || "").trim();
  if (!texto) return out;
  const janela = recentCaptions.slice(0, FORMULA_WINDOW);

  const abertura = assinaturaDeAbertura(extractOpener(texto));
  if (abertura.split(" ").length >= 2) {
    const iguais = janela.filter(
      (c) => assinaturaDeAbertura(extractOpener(c)) === abertura
    ).length;
    if (iguais > 0) {
      out.push({
        tipo: "abertura-repetida",
        detalhe: `abre igual a ${iguais} post(s) recente(s): "${extractOpener(texto).slice(0, 40)}…"`,
      });
    }
  }

  const cta = extractCta(texto);
  if (cta) {
    const chave = chaveDeForma(cta).split(" ").slice(0, 4).join(" ");
    const iguais = janela.filter((c) => {
      const outra = extractCta(c);
      return outra
        ? chaveDeForma(outra).split(" ").slice(0, 4).join(" ") === chave
        : false;
    }).length;
    if (iguais > 0) {
      out.push({
        tipo: "cta-repetida",
        detalhe: `mesma CTA de ${iguais} post(s) recente(s): "${cta.slice(0, 40)}…"`,
      });
    }
  }

  for (const { re, nome } of FORMULA_CRUTCHES) {
    if (re.test(texto)) {
      out.push({ tipo: "muleta", detalhe: `muleta de gerador: "${nome}"` });
    }
  }

  // Reaproveita a régua de abertura clichê do M-70/M-141 (fonte única — não
  // duplicar as regex aqui, senão as duas listas divergem no próximo ajuste).
  if (isClicheOpener(texto)) {
    out.push({ tipo: "muleta", detalhe: "abertura clichê (anti-slop)" });
  }

  return out;
}

/**
 * Bloco de instrução para o PROMPT. O par de sempre nesta casa: a instrução
 * pede, a trava determinística confere — prompt sozinho é sugestão.
 */
export function buildFormulaPromptBlock(
  recentCaptions: readonly string[]
): string {
  const janela = recentCaptions.slice(0, FORMULA_WINDOW);
  if (janela.length === 0) return "";

  const aberturas = [...new Set(janela.map((c) => extractOpener(c)).filter(Boolean))];
  const ctas = [...new Set(janela.map((c) => extractCta(c)).filter((x): x is string => !!x))];
  const omitir = shouldOmitCta(janela);

  const linhas = [
    "<anti_formula>",
    "Estes são os SEUS últimos posts. NÃO repita a forma deles.",
  ];
  // ATENÇÃO — listar SÓ proibições ancora o modelo justamente no que deve
  // evitar ("não pense num elefante"): com temperatura 0.7 ele produz a
  // variação mais próxima do exemplo ("o que você acha?" → "o que você pensa
  // sobre isso?"). Por isso cada proibição vem acompanhada do REPERTÓRIO que
  // se espera no lugar — é a alternativa que dá ao modelo onde ancorar.
  if (aberturas.length > 0) {
    linhas.push("ABERTURAS JÁ USADAS (não comece parecido):");
    for (const a of aberturas.slice(0, 6)) linhas.push(`  - "${a.slice(0, 60)}"`);
    linhas.push(
      "  → COMECE DE OUTRO JEITO: pelo fato cru e específico; pelo número que " +
        "surpreende; por uma cena concreta; por uma objeção ('parece bobagem, mas…'); " +
        "pelo detalhe que ninguém notou."
    );
  }
  if (ctas.length > 0) {
    linhas.push("PERGUNTAS FINAIS JÁ USADAS (não repita a fórmula):");
    for (const c of ctas.slice(0, 6)) linhas.push(`  - "${c.slice(0, 60)}"`);
    linhas.push(
      "  → VARIE O TIPO DE FECHO, não só as palavras: pergunta de EXPERIÊNCIA " +
        "('você usaria isso no seu trabalho?'), convite a MARCAR alguém, " +
        "pergunta de PREVISÃO ('quanto tempo até virar padrão?'), take " +
        "provocativo sem pergunta, ou simplesmente o fato final sem convite."
    );
  }
  linhas.push(
    "MULETAS PROIBIDAS: " +
      FORMULA_CRUTCHES.map((c) => `"${c.nome}"`).join(", ") +
      "."
  );
  if (omitir) {
    linhas.push(
      "ESTE POST NÃO LEVA PERGUNTA FINAL. Termine com uma AFIRMAÇÃO — um take, " +
        "uma constatação, um remate seco. 1 em cada 3 posts do dono termina " +
        "assim, sem convidar a comentar; é isso que faz o perfil soar gente e " +
        "não robô de engajamento."
    );
    // EXCEÇÃO DE CONTEÚDO: a cota é histórica e não sabe do que o post fala.
    // Numa notícia que mexe com o leitor (mudança de regra, banimento,
    // substituição de trabalho), calar a pergunta joga fora comentário que
    // viria sozinho. A régua aqui é variedade de FORMA, não mudez.
    linhas.push(
      "EXCEÇÃO: se a notícia for CONTROVERSA ou mexer diretamente com a vida " +
        "de quem lê (mudança de regra, banimento, preço, trabalho ameaçado), " +
        "você PODE fechar com pergunta mesmo neste post — desde que seja de um " +
        "TIPO diferente dos listados acima."
    );
  }
  linhas.push("</anti_formula>");
  return linhas.join("\n");
}
