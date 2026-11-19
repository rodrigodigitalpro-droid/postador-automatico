/**
 * M-227 mediu QUAL fecho a legenda usa (classifyCta) e trocou a CTA padrão
 * por pergunta fechada, mas isso é aposta, não medida. O M-228 testa os três
 * fechos que pedem ação (pergunta fechada, pergunta aberta, salvar/compartilhar)
 * com um bandit de Thompson: cada braço é uma Beta(1+s, 1+f), onde sucesso é o
 * post (≥48h) que recebeu AO MENOS um comentário de terceiro.
 *
 * Tudo aqui é PURO e reprodutível: o sorteio usa um PRNG com semente
 * determinística por (conta, dia), nunca Math.random. A leitura do banco fica
 * em src/orchestration/performance-loader.ts (loadCtaArmStats).
 */
import { envEnum } from "../config/env.js";
import {
  CLOSED_QUESTION_CTA_DIRECTIVE,
  classifyCta,
} from "../generation/formula-guard.js";

/** Braços do bandit — os fechos de classifyCta que pedem uma ação. */
export type CtaArm = "closed_question" | "open_question" | "save_share";

export const CTA_ARMS: readonly CtaArm[] = [
  "closed_question",
  "open_question",
  "save_share",
];

export type CtaArmStats = Record<CtaArm, { successes: number; failures: number }>;

/** Modo do bandit: 'off' não roda; 'shadow' só loga; 'on' muda a legenda. */
export type CtaBanditMode = "off" | "shadow" | "on";

/** M-228 — flag CTA_BANDIT. Default 'shadow': mede sem mexer na legenda. */
export function ctaBanditMode(): CtaBanditMode {
  return envEnum<CtaBanditMode>("CTA_BANDIT", ["off", "shadow", "on"], "shadow");
}

/** Post precisa de ≥48h para o comentário ter tempo de chegar. */
export const CTA_REWARD_MIN_AGE_MS = 48 * 60 * 60 * 1000;

/** Abaixo disso o braço está "frio": é escolhido antes de qualquer sorteio. */
export const CTA_WARMUP_SAMPLES = 6;

/** Piso de exploração: cada braço sai em pelo menos 15% das escolhas. */
export const CTA_EXPLORATION_FLOOR = 0.15;

export function emptyCtaArmStats(): CtaArmStats {
  return {
    closed_question: { successes: 0, failures: 0 },
    open_question: { successes: 0, failures: 0 },
    save_share: { successes: 0, failures: 0 },
  };
}

export interface CtaRewardPost {
  caption: string | null;
  comments: number | null;
  publishedAt: Date | null;
  /**
   * O motor postou o primeiro comentário próprio (M-227) neste post? Esse
   * comentário conta em comments e não é sinal do público: desconta 1.
   */
  ownFirstComment?: boolean;
}

/** PURA — recompensa: ao menos um comentário de terceiro. */
export function isCtaRewarded(
  comments: number | null,
  ownFirstComment = false
): boolean {
  const terceiros = (comments ?? 0) - (ownFirstComment ? 1 : 0);
  return terceiros >= 1;
}

/**
 * PURA — monta as contagens por braço a partir das publicações recentes.
 * Ignora post sem métrica (comments null), com menos de 48h e com fecho fora
 * dos braços (none/follow).
 */
export function tallyCtaArms(
  posts: readonly CtaRewardPost[],
  now: Date = new Date()
): CtaArmStats {
  const stats = emptyCtaArmStats();
  const cutoff = now.getTime() - CTA_REWARD_MIN_AGE_MS;
  for (const p of posts) {
    if (p.comments === null || p.comments === undefined) continue;
    if (!p.publishedAt || p.publishedAt.getTime() > cutoff) continue;
    const kind = classifyCta(p.caption ?? "");
    if (!(CTA_ARMS as readonly string[]).includes(kind)) continue;
    const arm = kind as CtaArm;
    if (isCtaRewarded(p.comments, p.ownFirstComment)) stats[arm].successes++;
    else stats[arm].failures++;
  }
  return stats;
}

/** PURA — hash FNV-1a de 32 bits (semente estável a partir de string). */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Semente do dia da conta: mesma conta + mesmo dia (UTC) = mesmo sorteio. */
export function ctaBanditSeed(accountId: string, day: Date): number {
  return fnv1a(`${accountId}|${day.toISOString().slice(0, 10)}`);
}

/** PRNG mulberry32 — uniformes em [0, 1), reprodutível pela semente. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gamma(k, 1) com k inteiro: soma de k exponenciais (exato, sem rejeição). */
function sampleGammaInt(k: number, rng: () => number): number {
  let soma = 0;
  for (let i = 0; i < k; i++) soma -= Math.log(1 - rng());
  return soma;
}

/** PURA dado o rng — amostra de Beta(a, b) com a, b inteiros ≥ 1. */
export function sampleBeta(a: number, b: number, rng: () => number): number {
  const x = sampleGammaInt(a, rng);
  const y = sampleGammaInt(b, rng);
  return x / (x + y);
}

export interface CtaArmChoice {
  arm: CtaArm;
  /** Como o braço saiu: aquecimento, piso de exploração ou Thompson. */
  reason: "warmup" | "exploration" | "thompson";
}

/**
 * PURA dado o rng — escolhe o braço.
 * 1. Aquecimento: algum braço com < 6 amostras → o MENOS amostrado (empate:
 *    ordem de CTA_ARMS).
 * 2. Piso: com probabilidade 3 × 15%, braço uniforme — cada um sai em ≥15%.
 * 3. Senão, Thompson: maior amostra de Beta(1+s, 1+f).
 */
export function chooseCtaArm(
  stats: CtaArmStats,
  rng: () => number
): CtaArmChoice {
  const total = (arm: CtaArm) => stats[arm].successes + stats[arm].failures;
  let menos: CtaArm = CTA_ARMS[0];
  for (const arm of CTA_ARMS) if (total(arm) < total(menos)) menos = arm;
  if (total(menos) < CTA_WARMUP_SAMPLES) return { arm: menos, reason: "warmup" };

  const u = rng();
  const piso = CTA_EXPLORATION_FLOOR * CTA_ARMS.length;
  if (u < piso) {
    const idx = Math.min(
      CTA_ARMS.length - 1,
      Math.floor((u / piso) * CTA_ARMS.length)
    );
    return { arm: CTA_ARMS[idx], reason: "exploration" };
  }

  let melhor: CtaArm = CTA_ARMS[0];
  let melhorValor = -1;
  for (const arm of CTA_ARMS) {
    const v = sampleBeta(
      1 + stats[arm].successes,
      1 + stats[arm].failures,
      rng
    );
    if (v > melhorValor) {
      melhorValor = v;
      melhor = arm;
    }
  }
  return { arm: melhor, reason: "thompson" };
}

/** Escolha do dia da conta — semente (conta, dia). */
export function chooseCtaArmForAccount(
  stats: CtaArmStats,
  accountId: string,
  day: Date = new Date()
): CtaArmChoice {
  return chooseCtaArm(stats, mulberry32(ctaBanditSeed(accountId, day)));
}

const OPEN_QUESTION_CTA_DIRECTIVE =
  "CTA DE COMENTÁRIO (M-228 — prevalece sobre qualquer regra de CTA acima): " +
  "feche com UMA pergunta ABERTA curta que convide o leitor a contar a " +
  "própria experiência com o fato específico desta notícia (nomeie a " +
  "ferramenta/novidade). PROIBIDO o genérico 'o que você acha?'. Não use " +
  "'salva esse post' como fecho e não empilhe outro convite depois da pergunta.";

const SAVE_SHARE_CTA_DIRECTIVE =
  "CTA DE SALVAR (M-228 — prevalece sobre qualquer regra de CTA acima): " +
  "feche com UM convite curto para SALVAR o post ou MANDAR pra alguém que " +
  "precisa ver esta novidade, ligado ao uso concreto dela. NÃO termine com " +
  "pergunta e não empilhe outro convite.";

/** Diretiva de CTA (ctaDirective do tweet-reel-copy) de cada braço. */
export function ctaDirectiveForArm(arm: CtaArm): string {
  switch (arm) {
    case "closed_question":
      return CLOSED_QUESTION_CTA_DIRECTIVE;
    case "open_question":
      return OPEN_QUESTION_CTA_DIRECTIVE;
    case "save_share":
      return SAVE_SHARE_CTA_DIRECTIVE;
  }
}

/** Resumo de log: "closed_question=3/9 open_question=1/7 save_share=0/6". */
export function formatCtaArmStats(stats: CtaArmStats): string {
  return CTA_ARMS.map(
    (a) => `${a}=${stats[a].successes}/${stats[a].successes + stats[a].failures}`
  ).join(" ");
}
