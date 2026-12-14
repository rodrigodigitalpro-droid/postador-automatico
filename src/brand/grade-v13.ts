/**
 * grade-v13 — P-0009/T-25: a fase imediata da grade v1.3 do Playbook de
 * @inteligenciafelix (§3.0.4 e bloco v1.3 da §8.10, gravados pela Copy em
 * 14/12/2026). PURO: os dados e as contas; quem lê e grava o banco é o script
 * `scripts/p0009-t25-grade.ts` (pronto, NÃO aplicado).
 *
 *   - GRADE_V13: as chaves do bloco v1.3 da §8.10 que o robô lê, em JSON, sem
 *     mudar valor (Instagram às 12h30, Threads 8h e 10h30, 20h desligado,
 *     Stories e Short sem vaga enquanto o produtor deles está `off`);
 *   - AGENDA_15_A_21: a pauta de cada vaga da semana 15–21/12 (§3.0.4);
 *   - AJUSTES_DE_PAUTAS: os formatos e status que a semana pede;
 *   - aplicarGradeV13(antes): o parametros_marca de depois;
 *   - simularSemana: o plano de cada dia com a pauta de cada vaga.
 */
import { lerParametrosMarca, travaEmVigor, type ParametrosMarca } from "./parametros-marca.js";
import { escolherPauta, motivoDaTrava, type Pauta, type UsoNaRede } from "./pautas.js";
import { planoDoDia } from "./vagas.js";
import { pautaDaAgenda, pautasReservadas } from "./trava-pauta.js";

const DIAS7 = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"] as const;

/** Os domínios liberados pelo Arquiteto em 14/12 (T-24) e pelo Playbook v1.3. */
export const DOMINIOS_V13 = ["higgsfield.ai", "claude.com", "blog.google"] as const;

/** O bloco v1.3 da §8.10, em JSON (as chaves que sobrepõem o parametros_marca). */
export const GRADE_V13 = {
  fase_grade: "transicao",
  teto_linha_pct: 50,
  frequencia: {
    threads: { por_dia: 2, por_semana: 14, fonte: "dono", recalibrar: false },
    instagram: { por_dia: 1, por_semana: 7, fonte: "dossie", recalibrar: false },
    stories: { por_dia: 3, por_semana: 21, fonte: "dossie_socialinsider", recalibrar: true, meta_por_dia: [5, 8] },
    shorts: { por_dia: 1, por_semana: 7, fonte: "dossie", recalibrar: false },
  },
  segundo_horario_feed: { hora: "20:00", ligado: false },
  grade: {
    threads: { demo: 6, noticia: 0, do_zero: 4, por_tras: 0, por_tras_robo: 4 },
    instagram: { demo: 3, noticia: 0, do_zero: 2, por_tras: 0, por_tras_robo: 2 },
    stories: { segue_post_do_feed: true },
    shorts: { demo: 3, noticia: 0, do_zero: 2, por_tras: 0, por_tras_robo: 2 },
  },
  grade_b: {
    threads: { demo: 4, noticia: 3, do_zero: 3, por_tras: 0, por_tras_robo: 4 },
    instagram: { demo: 2, noticia: 1, do_zero: 2, por_tras: 0, por_tras_robo: 2 },
    shorts: { demo: 2, noticia: 1, do_zero: 2, por_tras: 0, por_tras_robo: 2 },
  },
  formatos_instagram: { reel: 6, carrossel: 1, imagem_unica: 0 },
  short_acompanha_reel: true,
  vagas_semana: {
    threads: {
      seg: ["do_zero@08:00", "demo@10:30"],
      ter: ["demo@08:00", "por_tras_robo@10:30"],
      qua: ["demo@08:00", "do_zero@10:30"],
      qui: ["demo@08:00", "por_tras_robo@10:30"],
      sex: ["por_tras_robo@08:00", "demo@10:30"],
      sab: ["do_zero@08:00", "demo@10:30"],
      dom: ["por_tras_robo@08:00", "do_zero@10:30"],
    },
    shorts: {
      seg: ["do_zero@12:30"],
      ter: ["demo@12:30"],
      qua: ["demo@12:30"],
      qui: ["demo@12:30"],
      sex: ["por_tras_robo@12:30"],
      sab: ["do_zero@12:30"],
      dom: ["por_tras_robo@12:30"],
    },
    instagram: {
      seg: ["carrossel_do_zero@12:30"],
      ter: ["reel_demo@12:30"],
      qua: ["reel_demo@12:30"],
      qui: ["reel_demo@12:30"],
      sex: ["reel_por_tras_robo@12:30"],
      sab: ["reel_do_zero@12:30"],
      dom: ["reel_por_tras_robo@12:30"],
    },
    stories: {
      seg: ["s2_threads@10:00", "s1_do_zero@13:00", "s2_painel@20:00"],
      ...Object.fromEntries(
        (["ter", "qua", "qui", "sex", "sab", "dom"] as const).map((d) => [d, ["s2_threads@10:00", "s2_feed@13:00", "s1_feed@20:00"]])
      ),
    },
  },
  vagas_semana_b_troca: {
    threads: {
      qui: ["noticia@08:00", "por_tras_robo@10:30"],
      seg: ["do_zero@08:00", "noticia@10:30"],
      dom: ["por_tras_robo@08:00", "noticia@10:30"],
    },
    shorts: { qui: ["noticia@12:30"] },
    instagram: { qui: ["reel_noticia@12:30"] },
  },
  horarios: {
    threads: ["08:00", "10:30"],
    shorts: ["12:30"],
    instagram: ["12:30"],
    stories: ["10:00", "13:00", "20:00"],
  },
  janelas: {
    threads: [{ dias: [...DIAS7], horas: ["06:00-11:00"] }],
    instagram: [
      { dias: ["ter", "qua", "qui"], horas: ["11:00-15:00", "18:00-23:00"] },
      { dias: ["seg", "sex", "sab", "dom"], horas: ["11:00-15:00"] },
    ],
    shorts: [{ dias: [...DIAS7], horas: ["10:00-13:00", "20:00-22:00"] }],
    stories: [{ dias: [...DIAS7], horas: ["09:00-14:00", "18:00-23:00"] }],
  },
  preenchimento: {
    recuo_formato: { reel: "carrossel", short: "vazia_com_motivo", story: "sem_vaga" },
    ordem: ["por_tras_robo", "do_zero", "demo"],
    sem_pauta: "vazia_com_motivo",
    troca_quando_linha_entra: "dia_seguinte",
  },
  trava_pauta: {
    mesma_pauta_mesma_rede_dias: 7,
    mesma_ferramenta_max_por_rede_7d: 2,
    mesma_ferramenta_intervalo_min_h: 48,
    escopo: "rede",
  },
  reposicao: {
    conferir: "segunda",
    semanas_minimas_de_estoque: 2,
    consumo_semana: { demo: 6, do_zero_novas: 1, por_tras_robo_novas: 2 },
  },
  fontes_oficiais_acrescimo: [...DOMINIOS_V13],
} as const;

/** O produtor da v1.3: o Demo segue `publica` no Threads e no carrossel; o resto `off`. */
export const PRODUTOR_V13 = {
  threads_texto: { demo: "publica", por_tras_robo: "off", do_zero: "off" },
  carrossel: { demo: "publica", do_zero: "off" },
  reel_short: { demo: "off", por_tras_robo: "off", do_zero: "off" },
  stories: { s1: "off", s2: "off" },
} as const;

/**
 * A pauta de cada vaga de 15 a 21/12 (Playbook §3.0.4 v1.3): data → rede → hora.
 * Preferência: a pauta que não passar na trava (ou falhar na captura) cede a
 * vaga à escolha de sempre.
 */
export const AGENDA_15_A_21: Record<string, Record<string, Record<string, string>>> = {
  "2026-12-15": { threads: { "08:00": "BP-29", "10:30": "BP-31" }, instagram: { "12:30": "BP-01" } },
  "2026-12-16": { threads: { "08:00": "BP-33", "10:30": "BP-32" }, instagram: { "12:30": "BP-30" } },
  "2026-12-17": { threads: { "08:00": "BP-30", "10:30": "BP-35" }, instagram: { "12:30": "BP-05" } },
  "2026-12-18": { threads: { "08:00": "BP-01", "10:30": "BP-40" }, instagram: { "12:30": "BP-04" } },
  "2026-12-19": { threads: { "08:00": "BP-04", "10:30": "BP-06" }, instagram: { "12:30": "BP-29" } },
  "2026-12-20": { threads: { "08:00": "BP-21", "10:30": "BP-03" }, instagram: { "12:30": "BP-06" } },
  "2026-12-21": { threads: { "08:00": "BP-34", "10:30": "BP-36" }, instagram: { "12:30": "BP-35" } },
};

/**
 * Formatos e status que a semana pede (§3.0.4): uma pauta sai em várias redes
 * como variante nativa (RB61). Só ACRESCENTA formato, nunca tira (lei 5).
 *   - status: BP-37 espera o ajuste de texto do Revisor ("primeiro acesso
 *     exclusivo"); BP-38 fica fora desta semana (mesma semana do BP-01) e
 *     volta em 22/12; BP-07 sai (desatualizado, o BP-30 substitui).
 */
export const AJUSTES_DE_PAUTAS = {
  formatos: {
    "BP-01": ["carrossel"],
    "BP-06": ["carrossel"],
    "BP-29": ["threads_texto", "carrossel"],
    "BP-30": ["threads_texto"],
    "BP-33": ["threads_texto", "carrossel"],
    "BP-34": ["threads_texto"],
    "BP-35": ["carrossel"],
  } as Record<string, string[]>,
  status: {
    "BP-37": { status: "pausada", motivo: "espera o ajuste do Revisor no texto (primeiro acesso exclusivo), Playbook §3.0.4" },
    "BP-38": { status: "pausada", motivo: "fora da semana 15-21/12 (mesma semana do BP-01); volta em 22/12, Playbook §3.0.4" },
    "BP-07": { status: "pausada", motivo: "desatualizado (o limite do Gemini reinicia a cada 5 horas); o BP-30 substitui, Playbook §3.0.3" },
  } as Record<string, { status: string; motivo: string }>,
};

/** Aplica os ajustes às pautas (as da carga e as do banco). PURO. */
export function ajustarPautas<T extends { id: string; formatos: string[]; status: string }>(pautas: readonly T[]): T[] {
  return pautas.map((p) => {
    const mais = AJUSTES_DE_PAUTAS.formatos[p.id] ?? [];
    const st = AJUSTES_DE_PAUTAS.status[p.id];
    return {
      ...p,
      formatos: [...new Set([...p.formatos, ...mais])],
      status: st ? st.status : p.status,
    };
  });
}

/**
 * O parametros_marca de depois: o de antes com o bloco v1.3 por cima, a
 * agenda da semana, o produtor da v1.3 (mantém o que já estava e só acrescenta
 * as linhas `off` e os Stories) e `fontes_oficiais` com os 3 domínios. A
 * `v1_1.grade` sai do bloco v1.1 (senão ela sobreporia a grade nova), e o
 * histórico guarda o antes (lei 5). PURO.
 */
export function aplicarGradeV13(antes: Record<string, unknown>): Record<string, unknown> {
  const depois = structuredClone(antes) as Record<string, any>;
  for (const [k, v] of Object.entries(GRADE_V13)) depois[k] = structuredClone(v);
  depois.agenda_pautas = structuredClone(AGENDA_15_A_21);
  depois.fontes_oficiais = [...new Set([...((antes.fontes_oficiais as string[]) ?? []), ...DOMINIOS_V13])];
  const p = (depois.produtor ?? {}) as Record<string, any>;
  for (const [formato, linhas] of Object.entries(PRODUTOR_V13)) {
    p[formato] = { ...linhas, ...(p[formato] ?? {}) };
  }
  // o modo que já estava (o dono ligou o Demo nos deploys 1 e 2) não muda aqui
  p.ensaio_por_rodada = { ...(p.ensaio_por_rodada ?? {}), rodadas_antes_de_ligar: 1 };
  depois.produtor = p;
  if (depois.v1_1 && typeof depois.v1_1 === "object") delete depois.v1_1.grade;
  return depois;
}

// ── simulação ─────────────────────────────────────────────────────────────

export interface LinhaSimulada {
  data: string;
  rede: string;
  vaga: string;
  hora: string;
  formato: string | null;
  linha: string | null;
  pauta: string | null;
  ferramenta: string | null;
  daAgenda: boolean;
  motivo: string | null;
}

const instante = (data: string, hora: string) => new Date(`${data}T${hora}:00-03:00`);

/**
 * Simula as vagas de várias datas, em ordem de hora, como o robô faria (cada
 * post gravado entra no histórico da rede antes da vaga seguinte). Supõe que a
 * captura de cada pauta abre (a troca por captura falhada é da task). PURO.
 */
export function simularSemana(input: {
  params: ParametrosMarca;
  pautas: readonly Pauta[];
  /** os posts que já ocuparam cada rede antes da semana */
  historico: Record<string, UsoNaRede[]>;
  datas: readonly string[];
  /** false = ignora a agenda (só a escolha de sempre) */
  usarAgenda?: boolean;
  /** pautas que a captura não abre (vão para a próxima, como na task) */
  capturaFalha?: readonly string[];
}): LinhaSimulada[] {
  const out: LinhaSimulada[] = [];
  const hist: Record<string, UsoNaRede[]> = Object.fromEntries(
    Object.entries(input.historico).map(([r, h]) => [r, [...h]])
  );
  const regra = travaEmVigor(input.params);
  for (const data of input.datas) {
    const { vagas, vazias } = planoDoDia(input.params, data);
    const todas = [
      ...vagas.map((v) => ({ tipo: "vaga" as const, v, hora: v.hora })),
      ...vazias.map((v) => ({ tipo: "vazia" as const, v, hora: v.hora ?? "00:00" })),
    ].sort((a, b) => a.hora.localeCompare(b.hora) || a.v.rede.localeCompare(b.v.rede));
    for (const item of todas) {
      if (item.tipo === "vazia") {
        out.push({ data, rede: item.v.rede, vaga: item.v.vaga, hora: item.hora, formato: null, linha: null, pauta: null, ferramenta: null, daAgenda: false, motivo: item.v.motivo });
        continue;
      }
      const v = item.v;
      const quando = instante(data, v.hora);
      const historicoRede = regra.escopo === "rede" ? (hist[v.rede] ?? []) : Object.values(hist).flat();
      const trava = {
        historico: historicoRede,
        instante: quando,
        mesmaPautaDias: regra.mesma_pauta_mesma_rede_dias,
        maxFerramenta: regra.mesma_ferramenta_max_por_rede_7d,
        intervaloMinH: regra.mesma_ferramenta_intervalo_min_h,
      };
      const preferida = input.usarAgenda === false ? null : pautaDaAgenda(input.params, data, v.rede, v.hora);
      const excluir = [...(input.capturaFalha ?? [])];
      const reservadas = input.usarAgenda === false ? [] : pautasReservadas(input.params, v.rede, data, v.hora);
      const pauta = escolherPauta(input.pautas, { linha: v.linha, formato: v.formato, trava, preferida, excluir, reservadas });
      let motivo: string | null = null;
      if (preferida && pauta?.id !== preferida) {
        const pp = input.pautas.find((p) => p.id === preferida);
        motivo = !pp
          ? `${preferida} da agenda não está no banco`
          : pp.status !== "ativa"
            ? `${preferida} da agenda está ${pp.status}`
            : !pp.formatos.includes(v.formato)
              ? `${preferida} da agenda não tem o formato ${v.formato}`
              : excluir.includes(preferida)
                ? `${preferida} da agenda: a captura falhou`
                : `${preferida} da agenda barrada: ${motivoDaTrava(pp, trava) ?? "?"}`;
      }
      if (!pauta) motivo = `${motivo ? `${motivo}; ` : ""}sem pauta livre (${v.linha}, ${v.formato}) na trava: vaga vazia`;
      out.push({
        data,
        rede: v.rede,
        vaga: v.vaga,
        hora: v.hora,
        formato: v.formato,
        linha: v.linha,
        pauta: pauta?.id ?? null,
        ferramenta: pauta?.ferramenta ?? null,
        daAgenda: Boolean(pauta && pauta.id === preferida),
        motivo,
      });
      if (pauta) (hist[v.rede] ??= []).push({ pautaId: pauta.id, ferramenta: pauta.ferramenta, quando });
    }
  }
  return out;
}

/** A tabela da simulação em Markdown. */
export function tabelaDaSimulacao(linhas: readonly LinhaSimulada[]): string {
  const cab = "| data | rede | vaga | hora | formato/linha | pauta | ferramenta | agenda | motivo |\n|---|---|---|---|---|---|---|---|---|";
  return [
    cab,
    ...linhas.map(
      (l) =>
        `| ${l.data} | ${l.rede} | ${l.vaga} | ${l.hora} | ${l.formato ? `${l.formato}/${l.linha}` : "-"} | ${l.pauta ?? "**vazia**"} | ${l.ferramenta ?? "-"} | ${l.daAgenda ? "sim" : "não"} | ${l.motivo ?? "-"} |`
    ),
  ].join("\n");
}

/** Lê o parametros_marca de depois e diz se o leitor aceita. */
export function conferirLeitura(depois: unknown) {
  return lerParametrosMarca(depois);
}
