/**
 * account-to-config — Mapeia uma linha de `socialAccounts` (banco do dashboard)
 * para um `ClientConfig` validável, usado pela orquestração multiusuário
 * (task enqueue-for-active-accounts).
 *
 * Função pura e testável: NÃO toca no banco e NÃO dispara tasks. A validação
 * final via ClientConfigSchema.safeParse fica a cargo do chamador.
 *
 * Segurança: o bloco `instagram` é SINTÉTICO. O fluxo SaaS publica lendo o
 * accessToken do banco (publish-approved), nunca de env var; portanto
 * `accessTokenEnvVar` aponta para um nome placeholder ("UNUSED_SAAS_TOKEN")
 * que jamais é resolvido por enqueue-content. O accessToken real NUNCA entra
 * aqui — não há como vazá-lo a partir do ClientConfig.
 */
import type { SocialAccount } from "../db/schema.js";

/**
 * Nome (placeholder) da env var de token no bloco instagram sintético.
 * Satisfaz o regex do schema (/^[A-Z_][A-Z0-9_]*$/) sem expor segredo: o fluxo
 * SaaS desacopla geração (enqueue-content) de publicação (publish-approved, que
 * lê o token do banco), então esse nome jamais é resolvido.
 */
export const SYNTHETIC_INSTAGRAM_TOKEN_ENV_VAR = "UNUSED_SAAS_TOKEN";

const VALID_TONS = ["formal", "casual", "inspirador", "humoristico"] as const;
type Tom = (typeof VALID_TONS)[number];

const VALID_MODOS = ["manual", "ia-sem-dados", "ia-com-dados"] as const;
type Modo = (typeof VALID_MODOS)[number];

const VALID_IDIOMAS = ["pt-BR", "en-US", "es-ES"] as const;
type Idioma = (typeof VALID_IDIOMAS)[number];

// M-109 #controle-de-marca — presets válidos de voz do reel. `reel_voice` é
// text no banco (nullable): normalizamos aqui pra só repassar um preset válido;
// qualquer outra coisa (null / valor legado) → undefined = padrão do sistema.
const VALID_REEL_VOICES = ["masculina", "feminina"] as const;
type ReelVoice = (typeof VALID_REEL_VOICES)[number];

const DEFAULT_TOM: Tom = "inspirador";
const DEFAULT_MODO: Modo = "ia-sem-dados";
const DEFAULT_IDIOMA: Idioma = "pt-BR";
const DEFAULT_FREQUENCIA = 3;

/**
 * Saída do mapeamento. Quando `config` é null, a conta deve ser pulada e
 * `skipReason` explica o motivo (ex.: sem nicho). O formato é um objeto plano
 * compatível com ClientConfig (validado pelo chamador via safeParse).
 */
export interface AccountToConfigResult {
  config: AccountClientConfig | null;
  skipReason?: string;
}

/** Forma do ClientConfig produzido (sem importar o tipo do schema zod). */
export interface AccountClientConfig {
  clientId: string;
  userId: string;
  socialAccountId: string;
  nicho: string;
  instagramHandle?: string;
  tom: Tom;
  idioma: Idioma;
  frequencia: number;
  modoAgendamento: Modo;
  // M-109 #controle-de-marca — controles do cliente (opcionais no ClientConfig).
  // Só incluímos a chave quando há valor a repassar; ausência = padrão/env.
  trendjackingEnabled?: boolean;
  followSlideEnabled?: boolean;
  reelVoice?: ReelVoice;
  instagram: {
    pageId: string;
    accessTokenEnvVar: string;
  };
}

/** Valida `tom` contra o enum; default 'inspirador' se ausente/ inválido. */
function normalizeTom(value: string | null | undefined): Tom {
  return VALID_TONS.includes(value as Tom) ? (value as Tom) : DEFAULT_TOM;
}

/** Valida `modoAgendamento` contra o enum; default 'ia-sem-dados'. */
function normalizeModo(value: string | null | undefined): Modo {
  return VALID_MODOS.includes(value as Modo) ? (value as Modo) : DEFAULT_MODO;
}

/** Valida `idioma` contra o enum; default 'pt-BR'. */
function normalizeIdioma(value: string | null | undefined): Idioma {
  return VALID_IDIOMAS.includes(value as Idioma)
    ? (value as Idioma)
    : DEFAULT_IDIOMA;
}

/** Default 3; clamp em 1..7. Valores não-inteiros são arredondados. */
function normalizeFrequencia(value: number | null | undefined): number {
  if (value == null || Number.isNaN(value)) return DEFAULT_FREQUENCIA;
  const n = Math.round(value);
  return Math.min(7, Math.max(1, n));
}

/**
 * M-109 #controle-de-marca — valida o preset de voz do reel (coluna text
 * nullable). Só um preset válido passa; null / valor legado → undefined
 * (padrão do sistema, envs mandam).
 */
function normalizeReelVoice(
  value: string | null | undefined
): ReelVoice | undefined {
  return VALID_REEL_VOICES.includes(value as ReelVoice)
    ? (value as ReelVoice)
    : undefined;
}

/**
 * Mapeia uma conta social ativa para um ClientConfig.
 *
 * Pula (config=null) quando não há `nicho` — sem nicho não dá pra gerar bem.
 * Demais campos ausentes/ inválidos recebem defaults sensatos.
 */
export function accountToClientConfig(
  account: SocialAccount
): AccountToConfigResult {
  const nicho = account.nicho?.trim();
  if (!nicho) {
    return {
      config: null,
      skipReason: "conta sem nicho — geração de conteúdo não é confiável",
    };
  }

  const config: AccountClientConfig = {
    // clientId precisa casar /^[a-zA-Z0-9_-]+$/ — derivamos do id da conta.
    clientId: `saas-${account.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
    userId: account.userId,
    socialAccountId: account.id,
    nicho,
    tom: normalizeTom(account.tom),
    idioma: normalizeIdioma(account.idioma),
    frequencia: normalizeFrequencia(account.frequencia),
    modoAgendamento: normalizeModo(account.modoAgendamento),
    // M-109 #controle-de-marca — repassa os controles do cliente. As colunas
    // boolean são NOT NULL DEFAULT true → sempre true/false (repasse direto).
    // false desliga a feature SÓ nesta conta; o gate/env global segue mandando.
    trendjackingEnabled: account.trendjackingEnabled,
    followSlideEnabled: account.followSlideEnabled,
    // Bloco instagram SINTÉTICO — sem segredo. Publicação lê token do banco.
    instagram: {
      pageId: account.platformAccountId,
      accessTokenEnvVar: SYNTHETIC_INSTAGRAM_TOKEN_ENV_VAR,
    },
  };

  // Voz do reel: só inclui a chave quando há preset válido (null/legado → padrão).
  const reelVoice = normalizeReelVoice(account.reelVoice);
  if (reelVoice) {
    config.reelVoice = reelVoice;
  }

  if (account.platformUsername) {
    config.instagramHandle = account.platformUsername;
  }

  return { config };
}
