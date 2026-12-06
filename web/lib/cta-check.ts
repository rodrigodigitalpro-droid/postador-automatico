// web/lib/cta-check.ts
//
// M-109 #post-sob-medida — TRAVA DE CTA DESONESTA no painel (Post sob medida).
//
// PORQUÊ: o "Post sob medida" (M-104b) deixa o cliente ditar o assunto e a IA
// escrever o post; antes de disparar a task 'post-custom' precisamos barrar, com
// erro INLINE claro, a mesma família de promessa proibida que o motor barra —
// para o cliente corrigir na hora, e não descobrir só quando a task abortar.
//
// Esta é uma PORTA MÍNIMA do canônico do motor:
//   src/generation/quality-gate.ts -> detectCtaViolations / detectCtaViolationsInText
// Os regex são ESPELHADOS de lá (o painel é pacote separado e não importa o
// módulo do motor). Se as regras mudarem no motor, atualize AQUI também. O motor
// re-checa no post-custom (rede dupla) — aqui é só o feedback antecipado no painel.

/** Classes de violação — mesmas do motor (quality-gate.ts). */
export type CtaViolation =
  | 'link-na-bio'
  | 'entrega-dm-comentario'
  | 'oferta-inexistente'
  | 'url-inventada';

// ── Regex espelhados do motor (src/generation/quality-gate.ts) ──────────────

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
 * M-93 — URL/domínio inventado. A IA NUNCA deve escrever URL/site no conteúdo;
 * os links reais são anexados pelo SISTEMA na legenda, separadamente. Casa
 * http(s)://, www. e domínio.tld(/path) com TLDs comuns.
 */
const INVENTED_URL_RE =
  /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9][a-z0-9-]+\.(?:com|com\.br|net|org|io|ai|co|app|me|dev|xyz|site|online|store|tech|link|page|gg|tv|info|pro)\b(?:\/\S*)?/i;

// OFERTA INEXISTENTE — promete um deliverable que a conta NÃO tem (guia, e-book,
// PDF, planilha, checklist, template, aula, kit, material...). Espelha os blocos
// do motor (DELIVERABLE / OFFER_MAKER / FREE_READY / DELIVERY_LOC / FUTURE_TEASE
// / ACCESS_VERB) e as 7 combinações de FABRICATED_OFFER_RES.
const DELIVERABLE =
  'guias?|e-?books?|pdfs?|planilhas?|checklists?|templates?|apostilas?|infogr[áa]ficos?|cronogramas?|kits?|aulas?|mini-?cursos?|cursos?|treinamentos?|workbooks?|gui[ãa]o|materi(?:al|ais)|pacote\\s+de\\s+prompts?|lista\\s+completa';
const OFFER_MAKER =
  'baix\\w+|garant\\w+|assegur\\w+|receb\\w+|peg\\w+|adquir\\w+|resgat\\w+|disponibiliz\\w+|prepar\\w+|cri(?:ei|amos|ar|ando)|mont(?:ei|amos|ar|ando)|fiz|fizemos|fazendo|desenvolv\\w+|reuni|separ(?:ei|amos|ar|ando)|organiz\\w+|liber(?:ei|amos|ar|ando|o)|fa[çc]a\\s+o\\s+download';
const FREE_READY = 'gratuit\\w+|gr[áa]tis|pront[oa]s?|exclusiv\\w+|complet[oa]s?';
const DELIVERY_LOC = 'link|descri[çc][ãa]o|legenda|baix\\w+|download';
const FUTURE_TEASE =
  'em\\s+breve|logo\\s+(?:mais|logo)|fica\\s+de\\s+olho|nos?\\s+pr[óo]ximos?\\s+posts?|vem\\s+a[íi]|t[áa]\\s+vindo|tá\\s+chegando|aguard\\w+|em\\s+breve\\s+dispon[íi]vel';
const ACCESS_VERB =
  'acess\\w+|baix\\w+|receb\\w+|dispon[íi]ve(?:l|is)|liber\\w+|ter\\s+acesso|download';

const FABRICATED_OFFER_RES: RegExp[] = [
  new RegExp(`\\b(?:${OFFER_MAKER})\\b[^.\\n]{0,40}\\b(?:${DELIVERABLE})\\b`, 'i'),
  new RegExp(`\\b(?:${DELIVERABLE})\\b[^.\\n]{0,25}\\b(?:${FREE_READY})\\b`, 'i'),
  new RegExp(`\\b(?:${FREE_READY})\\b[^.\\n]{0,15}\\b(?:${DELIVERABLE})\\b`, 'i'),
  new RegExp(`\\bpr[óo]ximos?\\s+(?:${DELIVERABLE})\\b`, 'i'),
  new RegExp(`\\b(?:${DELIVERABLE})\\b[^.\\n]{0,30}\\b(?:${DELIVERY_LOC})\\b`, 'i'),
  new RegExp(`\\b(?:${DELIVERABLE})\\b[^.\\n]{0,80}\\b(?:${FUTURE_TEASE})\\b`, 'i'),
  new RegExp(`\\b(?:${FUTURE_TEASE})\\b[^.\\n]{0,60}\\b(?:${ACCESS_VERB})\\b`, 'i'),
];

function isFabricatedOffer(text: string): boolean {
  return FABRICATED_OFFER_RES.some((re) => re.test(text));
}

/**
 * Detecta as classes de CTA proibida em TEXTO LIVRE (já lowercased pelo chamador
 * ou aqui). Espelha detectCtaViolationsInText do motor.
 */
export function detectCtaViolationsInText(text: string): CtaViolation[] {
  const lower = text.toLowerCase();
  const violations: CtaViolation[] = [];
  if (BIO_PROMISE_RE.test(lower)) violations.push('link-na-bio');
  if (DM_DELIVERY_RE.test(lower)) violations.push('entrega-dm-comentario');
  if (isFabricatedOffer(lower)) violations.push('oferta-inexistente');
  if (INVENTED_URL_RE.test(lower)) violations.push('url-inventada');
  return violations;
}

/** Mensagem em pt-BR por classe — vira o erro inline mostrado ao cliente. */
const VIOLATION_MESSAGE: Record<CtaViolation, string> = {
  'link-na-bio':
    'A IA gerou uma promessa de "link na bio/perfil" — a conta não controla a bio. Ajuste os fatos (tire a menção a link na bio) e tente de novo.',
  'entrega-dm-comentario':
    'A IA prometeu enviar material por DM/comentário — a conta não entrega nada automático. Reescreva os fatos sem essa promessa e tente de novo.',
  'oferta-inexistente':
    'A IA prometeu um material (guia/e-book/PDF/planilha/checklist/aula) que a conta não tem. Tire a oferta de material dos fatos e tente de novo.',
  'url-inventada':
    'A IA escreveu uma URL/site no conteúdo — quase sempre inventado. Não inclua links nos fatos; se houver um link real, coloque-o só na legenda depois.',
};

/**
 * Junta legenda + corpo (slides) do conteúdo gerado e devolve as MENSAGENS de
 * violação em pt-BR (lista vazia = limpo). O chamador (createCustomPost) usa a
 * primeira como erro inline. Cobre os dois formatos da v1 do Post sob medida:
 * 'carousel' (slides) e 'text' (só caption).
 */
export function checkCustomContentCta(input: {
  caption: string;
  slides?: string[];
}): string[] {
  const parts = [input.caption ?? '', ...(input.slides ?? [])];
  const violations = detectCtaViolationsInText(parts.join('\n'));
  return violations.map((v) => VIOLATION_MESSAGE[v]);
}

// ============================================================
// M-160 — FAIL-FAST NA APROVAÇÃO/EDIÇÃO (espelho de
// src/publish/strip-system-appends.ts — mudam JUNTOS)
// ============================================================
//
// Incidente 18/07 19:30 (post 87f2b6bf): post APROVADO foi bloqueado só NA
// HORA DE PUBLICAR — o backstop via a legenda final e o link REAL do crédito
// da fonte ("Fonte original: https://x.com/...") casava a INVENTED_URL_RE.
// Regra do fundador: "ao invés de ficar aguardando, testar imediatamente".
// As TRÊS portas (aprovar, editar legenda, publicar) usam a MESMA régua: o
// que passa no clique passa na publicação; o que falharia às 19:30 falha AGORA
// com mensagem acionável.
//
// Os appends do MOTOR (crédito da fonte M-129/M-151, linha do funil DM M-114)
// são honestos por construção e saem antes do check — strip ESTREITO por
// formato + allowlist de domínios de fonte (linha "Fonte original" com domínio
// desconhecido NÃO é isentada).

const SOURCE_CREDIT_VIA_RE = /^(?:🎥|💬) via .+$/gimu;
const SOURCE_CREDIT_URL_RE =
  /^Fonte original: https?:\/\/(?:www\.)?(?:x\.com|twitter\.com|youtube\.com|youtu\.be|reddit\.com|redd\.it|v\.redd\.it|instagram\.com|tiktok\.com)\/\S*$/gimu;
const DM_FUNNEL_LINE_RE =
  /^💬 Comenta "[^"\n]+" que eu te mando o link no direct\.$/gimu;
// P-0009/T-02 — a linha "Página oficial: <URL>" do produtor do Playbook, só
// com os domínios oficiais das ferramentas (espelho de DOMINIOS_PAGINA_OFICIAL).
const OFFICIAL_PAGE_LINE_RE =
  /^Página oficial: https:\/\/(?:www\.)?(?:support\.google\.com|labs\.google|elevenlabs\.io|opus\.pro|help\.opus\.pro|runway\.com|help\.runwayml\.com|submagic\.co|about\.fb\.com|creators\.instagram\.com)\/\S*$/gimu;

/** Remove os blocos escritos deterministicamente pelo motor. PURA. */
export function stripSystemAppends(caption: string): string {
  return caption
    .replace(SOURCE_CREDIT_VIA_RE, '')
    .replace(SOURCE_CREDIT_URL_RE, '')
    .replace(DM_FUNNEL_LINE_RE, '')
    .replace(OFFICIAL_PAGE_LINE_RE, '')
    .trim();
}

/** Mensagens do contexto de APROVAÇÃO/EDIÇÃO — dizem o que fazer AGORA. */
const APPROVAL_MESSAGE: Record<CtaViolation, string> = {
  'link-na-bio':
    'A legenda promete "link na bio/perfil" — a conta não controla a bio, então a publicação seria bloqueada. Edite a legenda (tire a menção à bio) e tente de novo.',
  'entrega-dm-comentario':
    'A legenda promete enviar material por DM/comentário — sem o funil ativo essa entrega não existe, e a publicação seria bloqueada. Edite a legenda e tente de novo.',
  'oferta-inexistente':
    'A legenda promete um material (guia/e-book/PDF/planilha/aula) que a conta não tem — a publicação seria bloqueada. Edite a legenda removendo a oferta e tente de novo.',
  'url-inventada':
    'A legenda contém uma URL fora do padrão do sistema — a publicação seria bloqueada. Remova a URL da legenda e tente de novo.',
};

/**
 * Valida legenda+slides com a MESMA régua do backstop de publicação (strip dos
 * appends do motor + detecção de CTA desonesta). Lista vazia = vai publicar
 * sem bloqueio. Usada por approvePublication e updateCaption (fail-fast).
 */
export function checkPublicationCta(input: {
  caption: string | null;
  slides?: string | null;
}): string[] {
  let slidesText = '';
  if (input.slides) {
    try {
      const arr: unknown = JSON.parse(input.slides);
      slidesText = Array.isArray(arr)
        ? arr.filter((s): s is string => typeof s === 'string').join('\n')
        : '';
    } catch {
      slidesText = input.slides;
    }
  }
  const text = stripSystemAppends((input.caption ?? '') + '\n' + slidesText);
  return detectCtaViolationsInText(text).map((v) => APPROVAL_MESSAGE[v]);
}
