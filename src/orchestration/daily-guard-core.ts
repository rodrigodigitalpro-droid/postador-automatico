// src/orchestration/daily-guard-core.ts
//
// M-207 — as regras PURAS da guarda diária (a task em trigger/daily-guard.ts
// só faz I/O e orquestra). Separado por dois motivos: testar sem subir banco
// nem SDK do Trigger, e deixar a REGRA legível num arquivo curto.
//
// Contexto em trigger/daily-guard.ts.

/** Quantos posts o dia deveria ter (env acompanha o postsPerDay do produto). */
export const ALVO_POSTS_DIA = Number(process.env.DAILY_GUARD_TARGET ?? "3");

/**
 * Piso de candidatos COM VÍDEO abaixo do qual o radar conta como seco.
 *
 * Por que 2 e não 0: em 11/08/2026 o estoque chegou a zero e o dia seguinte
 * saiu sem reel e, por consequência, sem Story. Esperar zerar é esperar a
 * falha acontecer — com 2 de folga ainda dá tempo de varrer antes do enqueue
 * da manhã.
 */
export const PISO_ESTOQUE_VIDEO = 2;

export interface DiagnosticoDia {
  ok: boolean;
  faltamPosts: number;
  radarSeco: boolean;
}

/** PURA — o dia está saudável? É a regra de negócio da guarda. */
export function avaliaDia(input: {
  postsDoDia: number;
  estoqueVideo: number;
  alvo?: number;
  pisoVideo?: number;
}): DiagnosticoDia {
  const alvo = input.alvo ?? ALVO_POSTS_DIA;
  const piso = input.pisoVideo ?? PISO_ESTOQUE_VIDEO;
  const faltamPosts = Math.max(0, alvo - input.postsDoDia);
  const radarSeco = input.estoqueVideo < piso;
  return { ok: faltamPosts === 0 && !radarSeco, faltamPosts, radarSeco };
}

/**
 * PURA — o corpo do aviso. O TEXTO É O PRODUTO aqui: é a única coisa que o
 * dono vê quando algo dá errado, então ele diz o que foi tentado (não só o
 * número) e afirma que silêncio significa normalidade — senão o dono segue
 * conferindo por precaução, que é o hábito que o M-207 veio encerrar.
 */
export function montaAviso(input: {
  postsDoDia: number;
  alvo: number;
  estoqueVideo: number;
  tentouEnqueue: boolean;
  tentouVarredura: boolean;
  pisoVideo?: number;
}): { subject: string; html: string } {
  const { postsDoDia, alvo, estoqueVideo, tentouEnqueue, tentouVarredura } = input;
  const piso = input.pisoVideo ?? PISO_ESTOQUE_VIDEO;
  const linhas: string[] = [];
  if (postsDoDia < alvo) {
    linhas.push(
      `<li><b>${postsDoDia} de ${alvo} posts</b> no dia.` +
        (tentouEnqueue ? " O motor tentou replanejar e não conseguiu preencher." : "") +
        `</li>`
    );
  }
  if (estoqueVideo < piso) {
    linhas.push(
      `<li><b>${estoqueVideo} candidato(s) de vídeo</b> em estoque.` +
        (tentouVarredura ? " Uma varredura extra foi disparada e não trouxe material." : "") +
        ` Sem vídeo não há reel — e sem reel não há Story.</li>`
    );
  }
  const subject =
    postsDoDia < alvo
      ? `Postador: o dia está com ${postsDoDia} de ${alvo} posts`
      : `Postador: estoque de vídeo baixo (${estoqueVideo})`;
  const html = `
    <p>A guarda diária tentou corrigir sozinha e não deu conta. O que está pendente:</p>
    <ul>${linhas.join("")}</ul>
    <p style="color:#666;font-size:13px">
      Você só recebe este e-mail quando o motor NÃO conseguiu resolver.
      Silêncio significa que o dia está em ordem.
    </p>`;
  return { subject, html };
}

/**
 * PURA — janela do dia corrente em BRT, expressa em UTC.
 *
 * ⚠️ As colunas de `publications` são `timestamp` SEM fuso guardando UTC, e o
 * dia do dono é BRT (UTC-3). Errar isto desloca a contagem em 3h e a guarda
 * mediria o dia errado — o mesmo tipo de engano que já produziu dois falsos
 * alarmes nesta sessão, em direções opostas.
 */
export function janelaDoDiaBrt(agora: Date): { de: Date; ate: Date } {
  const brt = new Date(agora.getTime() - 3 * 3_600_000);
  const de = new Date(
    Date.UTC(brt.getUTCFullYear(), brt.getUTCMonth(), brt.getUTCDate(), 3, 0, 0)
  );
  return { de, ate: new Date(de.getTime() + 24 * 3_600_000) };
}
