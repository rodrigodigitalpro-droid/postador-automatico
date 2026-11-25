// src/intelligence/performance-signal.ts
//
// M-208 — O RADAR PASSA A OLHAR O QUE FUNCIONOU NA CONTA.
//
// ── O BURACO ──────────────────────────────────────────────────────────────
// Mandato do fundador (23/08/2026): "verifique as métricas e as postagens e
// veja o que precisa melhorar (...) ainda estou achando o engajamento fraco".
//
// Medindo 85 posts publicados: o ranking do radar (M-194 engajamento × M-203
// frescor × afinidade) nunca olhou para o desempenho dos posts DA CONTA. O
// projeto tem um analisador de performance, mas ele alimenta o prompt de copy
// — não a ESCOLHA do candidato. Ou seja: o motor repetia o mesmo critério de
// seleção tivesse o post anterior feito 4 ou 1.865 de alcance.
//
// ── O QUE OS DADOS MOSTRAM (e o que NÃO mostram) ──────────────────────────
// Distribuição real de alcance: 53% dos posts travam entre 100-199, 13% ficam
// em 200-999, e 12% passam de 1000. Vale seco no meio. O indicador que importa
// não é a média — é a TAXA DE POSTS QUE PASSAM DE 300 (hoje 20%).
//
// Os 10 que passaram de 1000 compartilham TEMA, não formato nem duração:
// utilidade imediata ("sua tarefa no Claude Code parou no meio?") ou IA ligada
// a algo com humor/emoção (o robô com skincare). Os que morrem são anúncio
// puro: "X lançou Y com Z features".
//
// ⚠️ O QUE FOI REFUTADO NA REVISÃO ADVERSARIAL, e por isso NÃO está aqui:
// "reel curto performa melhor" era RUÍDO. Medianas por faixa: <20s=126 (a
// PIOR), 20-35s=175, 35-60s=169, >60s=174; Kruskal-Wallis p >> 0,05. A média
// alta da faixa curta vinha de 2 outliers, e 8 dos 10 virais nem têm duração
// registrada. Duração NÃO entra no ranking — foi a hipótese que eu ia
// implementar antes de medir direito.
import { extractStrongTokens } from "./topic-overlap.js";
import { stripSystemAppends } from "../publish/strip-system-appends.js";

/**
 * Alcance mínimo para um post virar REFERÊNCIA de "deu certo".
 *
 * 200 e não 1000: com piso alto sobrariam 10 posts e o vocabulário
 * aprenderia de meia dúzia de exemplos (risco levantado na revisão). Com 200
 * a amostra sobe para ~27 e ainda fica acima do piso de distribuição
 * (53% dos posts travam em 100-199, então 200 já separa quem furou o teto).
 */
export const PISO_ALCANCE_REFERENCIA = 200;

/**
 * Um termo só entra no vocabulário se aparecer em pelo menos 2 posts bons.
 *
 * Sem isso, o nome próprio de UM viral (ex.: "skincare") viraria regra
 * eterna e o motor caçaria aquele assunto para sempre.
 */
export const MIN_POSTS_POR_TERMO = 2;

/**
 * Teto do bônus. 1.3 = no máximo +30%.
 *
 * A revisão adversarial levantou câmara de eco: realimentar desempenho sem
 * limite congela o repertório e o motor para de explorar. Por isso o sinal
 * é BÔNUS, nunca penalidade — candidato sem casamento fica em 1.0, não é
 * rebaixado. Quem ainda decide o vencedor é engajamento × frescor × nicho.
 */
export const TETO_BONUS = 1.3;

export interface PerformanceSignal {
  /** Termos que aparecem em 2+ posts de alto alcance. */
  termos: ReadonlySet<string>;
  /** Quantos posts formaram o sinal (0 = sinal vazio, fator sempre 1.0). */
  amostra: number;
}

/**
 * PURA — destila o vocabulário dos posts que furaram o teto de distribuição.
 *
 * Recebe as publicações já filtradas por alcance (o caller faz o SELECT) e
 * devolve o conjunto de termos recorrentes. Reusa `extractStrongTokens` e
 * `stripSystemAppends` do M-197/M-160 de propósito: o crédito da fonte que o
 * motor anexa em toda legenda ("via @autor", "Fonte original: https://…") é
 * boilerplate presente em 100% dos posts e envenenaria o vocabulário — foi
 * exatamente esse o bug do M-197b.
 */
export function buildPerformanceSignal(
  posts: ReadonlyArray<{ caption: string | null; reach: number | null }>
): PerformanceSignal {
  const bons = posts.filter(
    (p) => (p.reach ?? 0) >= PISO_ALCANCE_REFERENCIA && (p.caption ?? "").trim().length > 0
  );
  if (bons.length === 0) return { termos: new Set(), amostra: 0 };

  const contagem = new Map<string, number>();
  for (const p of bons) {
    // Set: um termo repetido DENTRO do mesmo post conta uma vez só, senão
    // uma legenda que repete a palavra 5 vezes sozinha atingiria o mínimo.
    const doPost = new Set(extractStrongTokens(stripSystemAppends(p.caption ?? "")));
    for (const t of doPost) contagem.set(t, (contagem.get(t) ?? 0) + 1);
  }
  const termos = new Set<string>();
  for (const [t, n] of contagem) if (n >= MIN_POSTS_POR_TERMO) termos.add(t);
  return { termos, amostra: bons.length };
}

/**
 * PURA — fator multiplicativo em [1.0, TETO_BONUS] para o título do candidato.
 *
 * Mede quanto do vocabulário vencedor aparece no título. Nunca desce de 1.0:
 * é bônus para quem lembra o que funcionou, não castigo para o resto.
 */
export function performanceBoost(
  titulo: string | null | undefined,
  sinal: PerformanceSignal
): number {
  if (sinal.amostra === 0 || sinal.termos.size === 0) return 1;
  const tokens = new Set(extractStrongTokens(stripSystemAppends(titulo ?? "")));
  if (tokens.size === 0) return 1;
  let casados = 0;
  for (const t of tokens) if (sinal.termos.has(t)) casados++;
  if (casados === 0) return 1;
  // Fração dos tokens do título que batem com o vocabulário vencedor,
  // saturando no teto. 3 termos casados já entregam o bônus cheio — acima
  // disso o ganho seria ilusório (título longo casa mais por acaso).
  const fracao = Math.min(1, casados / 3);
  return 1 + (TETO_BONUS - 1) * fracao;
}

/**
 * PURA — este slot é de EXPLORAÇÃO (ignora o sinal de desempenho)?
 *
 * A cota existe contra a câmara de eco: se todo slot perseguir o que já deu
 * certo, o motor deixa de descobrir assunto novo e o repertório congela. Um
 * slot por dia sai livre.
 *
 * Decidido pelo ÍNDICE do slot no dia, não por sorteio: sorteio tornaria o
 * resultado não-reprodutível e, como o M-190 aprendeu na marca (o
 * `slotIndex % 3` que chegava sempre 0), um contador que não chega quebra a
 * cota em silêncio. Aqui o índice vem do próprio laço de slots do enqueue.
 */
export function isSlotDeExploracao(slotIndex: number): boolean {
  return slotIndex === 0;
}

/** M-241 — env que religa o 4º fator do ranking (on|1|true). Default: OFF. */
export const RADAR_PERF_SIGNAL_ENV = "RADAR_PERF_SIGNAL";

/**
 * M-241 — o sinal de desempenho do M-208 entra no ranking?
 *
 * DESLIGADO POR PADRÃO, por medição (25/11/2026, 195 reels publicados):
 * construído com a 1ª metade dos posts (até 08/09), o vocabulário dos
 * vencedores NÃO previu a 2ª metade — Spearman(bônus, alcance) = 0,01, e os
 * reels que ganharam o bônus tiveram alcance mediano MENOR (114, n=55) que os
 * que não ganharam (131, n=43). Na mesma medição, nem o autor da fonte
 * (Kruskal-Wallis p=0,48; fora da amostra −0,77) nem o tipo de conteúdo
 * separaram vencedores de forma estável: com ~3 posts/dia, o alcance de cada
 * post desta conta é dominado por ruído e pelo período. Um reforço aprendido
 * de poucos exemplos persegue esse ruído — foi o que este fator fez por três
 * meses. Religar só com nova medição fora da amostra que mostre efeito.
 */
export function radarPerfSignalEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return /^(on|1|true)$/i.test((env[RADAR_PERF_SIGNAL_ENV] ?? "").trim());
}
