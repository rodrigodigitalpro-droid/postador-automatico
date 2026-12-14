// src/publish/strip-system-appends.ts
//
// M-160 — remove da legenda os blocos escritos DETERMINISTICAMENTE pelo MOTOR
// antes de re-checar CTA desonesta (backstop M-73 do publish e fail-fast da
// aprovação no painel).
//
// PORQUÊ (incidente real, 18/07 19:30, post 87f2b6bf): o backstop avaliava a
// legenda FINAL, e o "Fonte original: https://x.com/..." — link REAL do crédito
// da fonte, appendado pelo motor (M-129/M-151) — casava a INVENTED_URL_RE
// (desenhada pra URL escrita PELA IA). Post APROVADO pelo fundador foi
// bloqueado NA HORA DE PUBLICAR: falso positivo + slot perdido + 1º photo post
// do TikTok abortado. A doutrina já estava escrita no enqueue-content (M-114):
// appends do motor são honestos POR CONSTRUÇÃO (só nascem onde a entrega/fonte
// é real) — as travas existem pra vigiar o que a IA escreve.
//
// SEGURANÇA: o strip é ESTREITO por formato + allowlist de domínios de fonte.
// "Fonte original: https://golpe.xyz" NÃO é removido (domínio fora da
// allowlist) — se a IA fabricar uma linha parecida com URL inventada, a trava
// continua pegando.
//
// ESPELHADO em web/lib/cta-check.ts (painel valida na aprovação/edição — as
// TRÊS portas usam a MESMA régua; se mudar aqui, mude lá JUNTO).

/** Linha "via" do crédito da fonte (M-129/M-151): "🎥 via @autor — X". */
const SOURCE_CREDIT_VIA_RE = /^(?:🎥|💬) via .+$/gimu;

/**
 * Linha do link da fonte — SÓ com domínio de fonte conhecida (allowlist).
 * O sourceUrl vem do candidato do radar (X/YouTube/Reddit/IG/TikTok), nunca
 * da IA.
 */
const SOURCE_CREDIT_URL_RE =
  /^Fonte original: https?:\/\/(?:www\.)?(?:x\.com|twitter\.com|youtube\.com|youtu\.be|reddit\.com|redd\.it|v\.redd\.it|instagram\.com|tiktok\.com)\/\S*$/gimu;

/**
 * P-0009/T-02 (volta 1 do Revisor, item 1) — linha "Página oficial: <URL>" do
 * produtor do Playbook (legenda.ts, §5.2, RB31). O motor escreve a URL da
 * página oficial que o robô CAPTUROU no dia (nunca a IA). Sem este strip, o
 * backstop M-73 barrava TODO post do produtor (url-inventada).
 *
 * ESTREITO igual ao crédito da fonte: só o formato exato, só https e só os
 * domínios oficiais das ferramentas (o mesmo conjunto de
 * PARAMETROS_MARCA_INICIAIS.fontes_oficiais). "Página oficial: https://golpe.xyz"
 * ou a URL no meio do texto continuam presos.
 */
export const DOMINIOS_PAGINA_OFICIAL = [
  "support.google.com",
  "labs.google",
  "elevenlabs.io",
  "opus.pro",
  "help.opus.pro",
  "runway.com",
  "help.runwayml.com",
  "submagic.co",
  "about.fb.com",
  "creators.instagram.com",
  // P-0009/T-25: os domínios liberados pelo Arquiteto em 14/12 (BP-34, 36, 37, 39)
  "higgsfield.ai",
  "claude.com",
  "blog.google",
] as const;

const OFFICIAL_PAGE_LINE_RE = new RegExp(
  "^Página oficial: https://(?:www\\.)?(?:" +
    DOMINIOS_PAGINA_OFICIAL.map((d) => d.replace(/\./g, "\\.")).join("|") +
    ")/\\S*$",
  "gimu"
);

/** Linha do funil comentário→DM (M-114, buildDmFunnelLine — formato exato). */
const DM_FUNNEL_LINE_RE =
  /^💬 Comenta "[^"\n]+" que eu te mando o link no direct\.$/gimu;

/**
 * PURA — devolve a legenda SEM os blocos do motor, pronta pra passar em
 * detectCtaViolationsInText. Legenda sem appends volta intacta.
 */
export function stripSystemAppends(caption: string): string {
  return caption
    .replace(SOURCE_CREDIT_VIA_RE, "")
    .replace(SOURCE_CREDIT_URL_RE, "")
    .replace(DM_FUNNEL_LINE_RE, "")
    .replace(OFFICIAL_PAGE_LINE_RE, "")
    .trim();
}
