// src/generation/radar-clip-backtest.ts
//
// Fase 14 (2c, revisão) — o CRITÉRIO do backtest da conferência visual do clipe
// do radar (scripts/backtest-clip-check.mjs), numa função PURA e testada.
//
// POR QUÊ: o resumo antigo do script só contava os vídeos COM veredito. Na
// rodada 2 de 01/12/2026, dois dos três reels acima de 1.000 de alcance ficaram
// sem cota e o resumo dizia "1 de 1 aprovados" — parecia fechar. E a resposta
// de um reel da rodada 1 veio da RESERVA (outro modelo), contada como se fosse
// do modelo medido. Aqui, vídeo sem veredito ou respondido por outro modelo NÃO
// conta como aprovado, aparece pelo nome, e o critério só fecha quando todos os
// reels de referência (alcance de 1.000 ou mais) foram aprovados pelo modelo
// medido e todos os de 10 a 60 têm veredito dele.
//
// O que a máquina não decide fica listado para o humano: se os aprovados de 10
// a 60 são anúncio ou novidade para programador. E uma rodada não basta: a
// especificação (fase 14, item 2c) pede duas, em dias diferentes, com o mesmo
// modelo e o mesmo pedido.

/** Alcance a partir do qual o reel é referência de aprovação ("os que passaram de 1.000"). */
export const ALCANCE_DE_REFERENCIA = 1000;

/** Faixa de alcance dos anúncios e das novidades que a conferência tem de barrar. */
export const FAIXA_DE_DISPENSA = { min: 10, max: 60 } as const;

/** Um vídeo da rodada, como o script o vê. */
export interface VideoDoBacktest {
  /** Começo do id da publicação (8 caracteres). */
  curto: string;
  alcance: number;
  /** O que o juiz viu e QUEM respondeu; null = sem veredito. */
  review: { classe: string; modelo?: string } | null;
  /** A regra de dispensa aprovou? Só vale com `review`. */
  aprova: boolean;
  /** Por que não há veredito ("juiz-indisponivel (sem-cota)", "sem-quadros", "erro: …"). */
  semVeredito?: string;
}

/** O critério da rodada. */
export interface CriterioDoBacktest {
  /** true = referências todas aprovadas pelo modelo medido e faixa de 10 a 60 toda conferida. */
  fechou: boolean;
  /** O resumo, uma linha por item, pronto para imprimir. */
  linhas: string[];
}

/** 1000 → "1.000". */
function milhar(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * PURA — o critério da especificação (item 2c) sobre uma rodada do backtest.
 * `modelo` é o modelo medido (RADAR_CLIP_MODEL da rodada): resposta de outro
 * modelo não conta.
 */
export function criterioDoBacktest(
  videos: ReadonlyArray<VideoDoBacktest>,
  modelo: string
): CriterioDoBacktest {
  const doModelo = (v: VideoDoBacktest) => v.review !== null && v.review.modelo === modelo;
  const rotulo = (v: VideoDoBacktest) =>
    `${v.curto} (${milhar(v.alcance)}, ${
      v.review
        ? v.review.modelo === modelo
          ? v.review.classe
          : `${v.review.classe}, respondido por ${v.review.modelo ?? "modelo desconhecido"}`
        : (v.semVeredito ?? "sem veredito")
    })`;
  const lista = (grupo: VideoDoBacktest[]) => grupo.map(rotulo).join(", ") || "—";
  /** Sem veredito do modelo medido: nenhum, ou de outro modelo. */
  const naoMedidos = (grupo: VideoDoBacktest[]) => grupo.filter((v) => !doModelo(v));

  const referencia = videos.filter((v) => v.alcance >= ALCANCE_DE_REFERENCIA);
  const faixa = videos.filter(
    (v) => v.alcance >= FAIXA_DE_DISPENSA.min && v.alcance <= FAIXA_DE_DISPENSA.max
  );
  const resto = videos.filter((v) => !referencia.includes(v) && !faixa.includes(v));

  const refAprovados = referencia.filter((v) => doModelo(v) && v.aprova);
  const refDispensados = referencia.filter((v) => doModelo(v) && !v.aprova);
  const refSemMedida = naoMedidos(referencia);
  const faixaDispensados = faixa.filter((v) => doModelo(v) && !v.aprova);
  const faixaAprovados = faixa.filter((v) => doModelo(v) && v.aprova);
  const faixaSemMedida = naoMedidos(faixa);

  const faltas: string[] = [];
  if (referencia.length === 0) {
    faltas.push(`nenhum reel de alcance ${milhar(ALCANCE_DE_REFERENCIA)} ou mais na rodada`);
  }
  if (refDispensados.length > 0) {
    faltas.push(`${refDispensados.length} de referência dispensado(s)`);
  }
  if (refSemMedida.length > 0) {
    faltas.push(`${refSemMedida.length} de referência sem veredito do ${modelo}`);
  }
  if (faixa.length === 0) {
    faltas.push(`nenhum reel de alcance ${FAIXA_DE_DISPENSA.min} a ${FAIXA_DE_DISPENSA.max} na rodada`);
  }
  if (faixaSemMedida.length > 0) {
    faltas.push(
      `${faixaSemMedida.length} de ${FAIXA_DE_DISPENSA.min} a ${FAIXA_DE_DISPENSA.max} sem veredito do ${modelo}`
    );
  }
  const fechou = faltas.length === 0;

  return {
    fechou,
    linhas: [
      `- alcance de ${milhar(ALCANCE_DE_REFERENCIA)} ou mais (referência): ` +
        `${refAprovados.length} de ${referencia.length} aprovados pelo ${modelo}` +
        ` — dispensados: ${lista(refDispensados)}` +
        ` — sem veredito do ${modelo}: ${lista(refSemMedida)}`,
      `- alcance de ${FAIXA_DE_DISPENSA.min} a ${FAIXA_DE_DISPENSA.max}: ` +
        `${faixaDispensados.length} de ${faixa.length} dispensados` +
        ` — aprovados (confira se são anúncio ou novidade para programador): ${lista(faixaAprovados)}` +
        ` — sem veredito do ${modelo}: ${lista(faixaSemMedida)}`,
      `- os outros ${resto.length}: ` +
        `${resto.filter((v) => doModelo(v) && v.aprova).length} aprovados, ` +
        `${resto.filter((v) => doModelo(v) && !v.aprova).length} dispensados, ` +
        `${naoMedidos(resto).length} sem veredito do ${modelo}`,
      fechou
        ? `critério: FECHOU nesta rodada — falta conferir a olho os aprovados de ${FAIXA_DE_DISPENSA.min} a ${FAIXA_DE_DISPENSA.max}; ligar (on) pede DUAS rodadas assim, em dias diferentes, com o mesmo modelo e o mesmo pedido`
        : `critério: NÃO FECHOU — ${faltas.join("; ")}`,
    ],
  };
}
